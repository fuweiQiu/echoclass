"""Process queued EchoClass videos with faster-whisper on an authorized machine."""

import argparse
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

    def request(self, path, data=None):
        body = json.dumps(data).encode() if data is not None else None
        headers = {"Content-Type": "application/json", "Origin": self.origin, "User-Agent": "EchoClass-Video-Runner/1.0"}
        return self.opener.open(urllib.request.Request(self.origin + path, data=body, headers=headers), timeout=90)

    def api(self, path, data=None):
        with self.request(path, data) as response:
            return json.load(response)

    def jobs(self, action, data=None):
        return self.api("/api/manage/video-jobs/" + action, data)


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
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                return

    path = claim["url"]
    if path != "/api/manage/media/" + jid:
        raise RuntimeError("伺服器傳回的影片路徑不正確。")
    thread = threading.Thread(target=heartbeat, daemon=True)
    thread.start()
    try:
        with tempfile.TemporaryDirectory() as tmp:
            media = Path(tmp) / "lesson"
            with client.request(path) as response, media.open("wb") as local:
                for chunk in iter(lambda: response.read(1024 * 1024), b""):
                    local.write(chunk)
            source, info = model.transcribe(str(media), language=language, vad_filter=True,
                initial_prompt="以下是臺灣課程錄影的繁體中文逐字稿。" if language == "zh" else None)
            cues = []
            for segment in source:
                text = segment.text.strip()
                if text and segment.end > segment.start:
                    cues.append(f"{len(cues)+1}\n{timecode(segment.start)} --> {timecode(segment.end)}\n{text}")
                if info.duration:
                    progress = min(99, round(segment.end / info.duration * 100))
            if not cues:
                raise RuntimeError("未辨識到可用語音，請匯入字幕。")
            client.jobs("complete", {**credentials, "captions": "\n\n".join(cues)})
            print(f"完成 {job['title']}（{len(cues)} 段）", flush=True)
    except Exception:
        try:
            client.jobs("process-failed", {**credentials, "error": "背景轉錄未完成，請查看執行器或匯入字幕。"})
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
            pass
        raise
    finally:
        stop.set()
        thread.join(timeout=1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("origin", help="EchoClass 公開或本機網址")
    parser.add_argument("--email", required=True)
    parser.add_argument("--admin", action="store_true")
    parser.add_argument("--model", default="small")
    parser.add_argument("--language", default="zh", help="使用 auto 自動辨識語言")
    parser.add_argument("--once", action="store_true", help="處理完目前排程後離開")
    args = parser.parse_args()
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
                                process(client, job, model, None if args.language == "auto" else args.language)
                            if job["uploaded_at"] and job["mirror_status"] == "pending":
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

