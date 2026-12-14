"""Create timed SRT subtitles for EchoClass using a local CPU.

    python -m pip install -r scripts/requirements-transcription.txt
    python scripts/transcribe.py lesson.mp4
    python scripts/transcribe.py lesson.webm --output lesson.srt --language zh

The first run downloads model weights. Media remains on this computer.
"""

import argparse
import math
import os
import tempfile
from pathlib import Path


def timecode(seconds):
    millis = max(0, math.floor(seconds * 1000 + 0.5))
    hours, millis = divmod(millis, 3_600_000)
    minutes, millis = divmod(millis, 60_000)
    seconds, millis = divmod(millis, 1_000)
    return f"{hours:02}:{minutes:02}:{seconds:02},{millis:03}"


def main():
    parser = argparse.ArgumentParser(description="將課堂錄影轉成可匯入回課的 SRT 字幕。")
    parser.add_argument("media", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--model", default="small", help="Whisper 模型名稱或已下載的模型資料夾")
    parser.add_argument("--language", default="zh", help="語言代碼，例如 zh、en；auto 自動辨識")
    parser.add_argument("--force", action="store_true", help="允許取代既有字幕檔")
    args = parser.parse_args()
    if not args.media.is_file():
        parser.error("找不到影音檔案")
    output = args.output or args.media.with_suffix(".srt")
    if output.resolve() == args.media.resolve():
        parser.error("輸出不能覆寫原始影音")
    if output.exists() and not args.force:
        parser.error("字幕檔已存在，請指定其他路徑或加上 --force")
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        parser.exit(2, "請先安裝套件：python -m pip install -r scripts/requirements-transcription.txt\n")
    model = WhisperModel(args.model, device="cpu", compute_type="int8")
    segments, _ = model.transcribe(
        str(args.media), language=None if args.language == "auto" else args.language,
        vad_filter=True, initial_prompt="以下是臺灣課程錄影的繁體中文逐字稿。" if args.language == "zh" else None,
    )
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False) as temp:
            temp_path = Path(temp.name)
            count = 0
            for segment in segments:
                text = segment.text.strip()
                if not text or segment.end <= segment.start:
                    continue
                count += 1
                temp.write(f"{count}\n{timecode(segment.start)} --> {timecode(segment.end)}\n{text}\n\n")
        if count == 0:
            parser.exit(1, "未辨識到可匯入的語音片段。\n")
        if args.force:
            os.replace(temp_path, output)
        else:
            os.link(temp_path, output)
        print(f"已建立 {output}，共 {count} 個片段。請在教師教材管理頁匯入字幕。")
    finally:
        if temp_path is not None:
            temp_path.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
