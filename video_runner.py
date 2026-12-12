"""Process queued EchoClass videos with faster-whisper on an authorized machine."""

import argparse
import base64
import getpass
import http.cookiejar
import json
import os
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from transcribe import timecode


class EchoClass:
    def __init__(self, origin):
        url = urllib.parse.urlparse(origin)
        if not url.hostname or url.username or url.password or url.path not in ("", "/") or url.query or url.fragment:
            raise ValueError("請輸入網站首頁網址。")
        if url.scheme != "https" and (url.scheme != "http" or url.hostname not in ("localhost", "127.0.0.1")):
            raise ValueError("遠端服務須使用 HTTPS。")
        self.origin = origin.rstrip("/")
        self.cookies = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))

    def request(self, path, data=None, headers=None):
        body = json.dumps(data).encode() if data is not None else None
        request_headers = {"Content-Type": "application/json", "Origin": self.origin, "User-Agent": "EchoClass-Video-Runner/1.0"}
        if headers:
            request_headers.update(headers)
        return self.opener.open(urllib.request.Request(self.origin + path, data=body, headers=request_headers), timeout=90)

    def api(self, path, data=None):
        with self.request(path, data) as response:
            return json.load(response)

    def jobs(self, action, data=None):
        return self.api("/api/manage/video-jobs/" + action, data)


class HostedProcessor(EchoClass):
    def __init__(self, origin):
        super().__init__(origin)
        self.jwt = ""
        self.expires = 0
        self.lock = threading.Lock()

    def token(self):
        with self.lock:
            if self.expires > time.time() + 45:
                return self.jwt
            endpoint = urllib.parse.urlparse(os.environ["ACTIONS_ID_TOKEN_REQUEST_URL"])
            args = urllib.parse.parse_qsl(endpoint.query)
            args.append(("audience", "urn:echoclass:video-processor"))
            url = endpoint._replace(query=urllib.parse.urlencode(args)).geturl()
            request = urllib.request.Request(url, headers={
                "Authorization": "Bearer " + os.environ["ACTIONS_ID_TOKEN_REQUEST_TOKEN"],
                "Accept": "application/json",
            })
            with urllib.request.urlopen(request, timeout=20) as response:
                self.jwt = json.load(response)["value"]
            payload = self.jwt.split(".")[1]
            claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
            self.expires = claims["exp"]
            return self.jwt

    def request(self, path, data=None, headers=None):
        if path.startswith("/api/manage/media/"):
            path = "/api/processor/media/" + path.rsplit("/", 1)[-1]
        jwt = self.token()
        try:
            return super().request(path, data, {**(headers or {}), "X-Echo-Processor-Token": jwt})
        except urllib.error.HTTPError as error:
            if error.code == 401 and path == "/api/processor/jobs":
                try:
                    code=json.load(error).get("code")
                except (ValueError, AttributeError):
                    code=None
                print("OIDC rejected by the Site: " +
                    (code if code in ("PROCESSOR_TOKEN_REQUIRED","PROCESSOR_TOKEN_INVALID") else "upstream authorization"),flush=True)
            raise

    def jobs(self, action, data=None):
        return self.api("/api/processor/job/" + action, data)

    def queued(self):
        return self.api("/api/processor/jobs")["jobs"]

    def report(self, state):
        self.api("/api/processor/report", {"state": state})


def transcribe_media(model, media, language, on_progress):
    source, info = model.transcribe(str(media), language=language, vad_filter=True,
        initial_prompt="以下是臺灣課程錄影的繁體中文逐字稿。" if language == "zh" else None)
    cues = []
    for segment in source:
        text = segment.text.strip()
        if text and segment.end > segment.start:
            cues.append(f"{len(cues)+1}\n{timecode(segment.start)} --> {timecode(segment.end)}\n{text}")
        if info.duration:
            on_progress(min(99, round(segment.end / info.duration * 100)))
    if not cues:
        raise RuntimeError("未辨識到可用語音，請匯入字幕。")
    return cues


def process(client, job, model, language):
    jid = job["id"]
    try:
        claim = client.jobs("claim", {"id": jid})
    except urllib.error.HTTPError as error:
        if error.code != 409:
            raise
        return
    credentials = {"id": jid, "token": claim["token"]}
    if claim["source"] == "youtube":
        client.jobs("youtube-captions", credentials)
        return
    stop = threading.Event()
    progress = 0

    def heartbeat():
        while not stop.wait(15):
            try:
                client.jobs("heartbeat", {**credentials, "progress": progress})
            except urllib.error.HTTPError as error:
                if error.code in (401, 403, 404, 409):
                    return
            except (urllib.error.URLError, TimeoutError):
                continue

    path = claim["url"]
    if path != "/api/manage/media/" + jid:
        raise RuntimeError("伺服器傳回的影片路徑不正確。")
    thread = threading.Thread(target=heartbeat, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            media = Path(tmp) / "lesson"
            with client.request(path,headers={"X-Video-Lease": claim["token"]}) as response, media.open("wb") as local:
                for chunk in iter(lambda: response.read(1024 * 1024), b""):
                    local.write(chunk)

            def update(percent):
                nonlocal progress
                progress = percent

            cues = transcribe_media(model, media, language, update)
            client.jobs("complete", {**credentials, "captions": "\n\n".join(cues)})
            return len(cues)
    except Exception:
        try:
            client.jobs("process-failed", {**credentials, "error": "背景轉錄未完成，請查看執行器或匯入字幕。"})
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
            pass
        raise
    finally:
        stop.set()
        thread.join(timeout=1)


def hosted_run(args):
    client = HostedProcessor(args.origin)
    if args.report:
        client.report(args.report)
        return
    jobs = client.queued()
    if args.check:
        output = Path(os.environ["GITHUB_OUTPUT"])
        with output.open("a", encoding="utf-8") as handle:
            handle.write("pending=" + str(bool(jobs)).lower() + "\n")
            handle.write("needs_model=" + str(any(j["source"] == "file" and j["action"] == "process" for j in jobs)).lower() + "\n")
        return
    language = None if args.language == "auto" else args.language
    model = None

    def get_model():
        nonlocal model
        if model is None:
            from faster_whisper import WhisperModel
            model = WhisperModel(args.model, device="cpu", compute_type="int8")
        return model

    if args.verify_model:
        sample = Path(__file__).with_name("demo-statistics.mp4")
        segments = transcribe_media(get_model(), sample, "zh", lambda value: None)
        print(f"Public sample transcribed ({len(segments)} cues).",flush=True)
    deadline = time.monotonic() + 32 * 60
    counts = {"handled": 0, "failed": 0}
    for job in jobs:
        if time.monotonic() >= deadline:
            break
        try:
            if job["action"] == "process":
                process(client, job, get_model() if job["source"] == "file" else None, language)
            else:
                while time.monotonic() < deadline:
                    response = client.jobs("mirror", {"id": job["id"]})
                    if response["status"] != "pending":
                        if response["status"] == "failed":
                            counts["failed"] += 1
                        break
            counts["handled"] += 1
        except Exception:
            # Repository logs are public. Never print course names, URLs, captions, or exception payloads.
            counts["failed"] += 1
    client.report("verified" if args.verify_model else "idle")
    print(f"Queue pass finished. Handled {counts['handled']}; failed {counts['failed']}.",flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="EchoClass 公開或本機網址")
    parser.add_argument("--email")
    parser.add_argument("--admin", action="store_true")
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="zh", help="使用 auto 自動辨識語言")
    parser.add_argument("--once", action="store_true", help="處理完目前排程後離開")
    parser.add_argument("--hosted", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--verify-model", action="store_true")
    parser.add_argument("--report", choices=["setup_failed"])
    args = parser.parse_args()
    if args.hosted:
        try:
            hosted_run(args)
        except urllib.error.HTTPError as error:
            parser.exit(1, f"Hosted video processor received HTTP {error.code}.\n")
        except Exception:
            parser.exit(1,"Hosted video processor could not finish its startup or queue check.\n")
        return
    if not args.email:
        parser.error("需要 --email，或從 GitHub Actions 使用 --hosted。")
    from faster_whisper import WhisperModel

    client = EchoClass(args.origin)
    secret = os.environ.get("ECHO_RUNNER_PASSWORD") or getpass.getpass("回課登入密碼：")

    def login():
        client.api("/api/admin/login" if args.admin else "/api/login",
            {"email": args.email, "password": secret, "role": "teacher"})

    login()
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    while True:
        try:
            for course in client.api("/api/manage/courses"):
                status = client.jobs("list?course=" + urllib.parse.quote(course["id"], safe=""))
                for batch in status["batches"]:
                    for job in batch["jobs"]:
                        try:
                            if job["status"] == "queued":
                                count=process(client, job, model, None if args.language == "auto" else args.language)
                                if count:
                                    print(f"完成 {job['title']}（{count} 段）", flush=True)
                            if job["status"] == "completed" and job["uploaded_at"] and job["mirror_status"] == "pending":
                                while client.jobs("mirror", {"id": job["id"]})["status"] == "pending":
                                    pass
                        except (urllib.error.HTTPError, urllib.error.URLError, RuntimeError, ValueError) as error:
                            print(f"{job['title']}：{error}", flush=True)
            if args.once:
                break
        except urllib.error.HTTPError as error:
            if error.code in (401,403):
                login()
            else:
                raise
        time.sleep(8)


if __name__ == "__main__":
    main()

