"""Build original spoken MP4 lessons and aligned transcripts on Windows."""
import argparse
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import wave

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1] / 'demo'
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
VOICE = '''
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female,[System.Speech.Synthesis.VoiceAge]::Adult,0,[Globalization.CultureInfo]::GetCultureInfo('zh-TW'))
$voice.Rate=1
$i=0
foreach($script in (Get-Content -Raw -Encoding UTF8 (Join-Path $env:ECHO_DEMO_TEMP 'script.json') | ConvertFrom-Json)){
 $voice.SetOutputToWaveFile((Join-Path $env:ECHO_DEMO_TEMP "$i.wav"))
 $voice.Speak($script)
 $voice.SetOutputToNull()
 $i++
}
$voice.Dispose()
'''

def join_speech(folder, first, count, output):
    durations = []
    with wave.open(str(output), 'wb') as spoken:
        for index in range(first, first + count):
            with wave.open(str(folder / f'{index}.wav'), 'rb') as part:
                if not durations:
                    spoken.setparams(part.getparams())
                durations.append(part.getnframes() / part.getframerate())
                spoken.writeframes(part.readframes(part.getnframes()))
    return durations


def lesson_frame(lesson, title, lines, index):
    im = Image.new('RGB', (960, 540), lesson['color'])
    draw = ImageDraw.Draw(im)
    def font(size, code=False):
        name = 'consola.ttf' if code else 'msjh.ttc'
        return ImageFont.truetype('C:/Windows/Fonts/' + name, size)

    if lesson.get('courseId'):
        draw.text((58, 34), '回課   /   Python 入門', font=font(23), fill='#b7e8d0')
        draw.text((58, 82), title, font=font(49), fill='white')
        draw.rounded_rectangle((58, 175, 902, 451), radius=18, fill='#101e29', outline='#86bbad', width=2)
        draw.text((88, 204), lines[0], font=font(26), fill='#b7e8d0')
        for row, line in enumerate(lines[1:]):
            draw.text((88, 267 + 63 * row), line, font=font(37, line.isascii()), fill='white')
        draw.text((58, 485), lesson['title'], font=font(20), fill='#dcf0e7')
        for step in range(len(lesson['slides'])):
            x = 803 + step * 27
            draw.rounded_rectangle((x, 493, x + 17, 499), radius=3, fill='#b7e8d0' if step <= index else '#687e86')
    else:
        draw.text((60,40), '回課   /   '+lesson['title'].split('：')[0], font=font(25), fill='#bbead2')
        draw.text((60,90), title, font=font(55), fill='white')
        draw.rounded_rectangle((56,210,904,464), radius=16, fill='#172a32')
        for row, line in enumerate(lines):
            draw.text((90,238+61*row), line, font=font(30), fill='#c9efd7' if row==0 else 'white')
    return im


def run(lesson, output=ROOT):
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        scripts = [[slide[1]] if isinstance(slide[1], str) else slide[1] for slide in lesson['slides']]
        (folder / 'script.json').write_text(json.dumps([line for script in scripts for line in script], ensure_ascii=False), encoding='utf8')
        command = base64.b64encode(VOICE.encode('utf-16le')).decode()
        subprocess.run(['powershell', '-NoProfile', '-EncodedCommand', command], env={**os.environ, 'ECHO_DEMO_TEMP':temp}, check=True)
        offset = 0
        segments = []
        first = 0
        for index, (title, _, *lines) in enumerate(lesson['slides']):
            script = scripts[index]
            im = lesson_frame(lesson, title, lines, index)
            frame = folder / f'{index}.png'
            im.save(frame)
            narration = folder / f'slide-{index}.wav'
            durations = join_speech(folder, first, len(script), narration)
            first += len(script)
            clip = folder / f'{index}.mp4'
            subprocess.run([FFMPEG,'-v','error','-loop','1','-framerate','5','-i',str(frame),'-i',str(narration),
                            '-shortest','-c:v','libx264','-tune','stillimage','-pix_fmt','yuv420p',
                            '-af','volume=-6dB','-c:a','aac','-b:a','48k',str(clip)],check=True)
            info = subprocess.run([FFMPEG,'-i',str(clip)],capture_output=True,text=True).stderr
            h,m,s = map(float,re.search(r'Duration: (\d+):(\d+):([\d.]+)',info).groups())
            length = 3600*h+60*m+s
            cue = offset
            for line, duration in zip(script, durations):
                end = min(offset + length, cue + duration)
                segments.append({'start': round(cue, 2), 'end': round(end, 2), 'text': line})
                cue = end
            offset += length
        entry = folder / 'clips.txt'
        entry.write_text(''.join(f"file '{i}.mp4'\n" for i in range(len(scripts))))
        subprocess.run([FFMPEG,'-v','error','-y','-f','concat','-safe','0','-i',str(entry),'-c','copy','-movflags','+faststart',str(output/(lesson['id']+'.mp4'))],check=True)
        return segments

if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--intro', action='store_true', help='only build the additional chapter lessons')
    intro = parser.parse_args().intro
    prefix = 'intro' if intro else 'demo'
    output = ROOT / 'intro-media' if intro else ROOT
    output.mkdir(exist_ok=True)
    assets=json.loads((ROOT/f'{prefix}-lessons.json').read_text(encoding='utf8'))
    result={lesson['id']:run(lesson, output) for lesson in assets}
    (ROOT/f'{prefix}-segments.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf8')

