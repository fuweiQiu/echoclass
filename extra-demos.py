"""Build original spoken MP4 lessons and aligned transcripts on Windows."""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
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

def run(lesson):
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        (folder / 'script.json').write_text(json.dumps([s[1] for s in lesson['slides']], ensure_ascii=False), encoding='utf8')
        command = base64.b64encode(VOICE.encode('utf-16le')).decode()
        subprocess.run(['powershell', '-NoProfile', '-EncodedCommand', command], env={**os.environ, 'ECHO_DEMO_TEMP':temp}, check=True)
        offset = 0
        segments = []
        for index, (title, script, *lines) in enumerate(lesson['slides']):
            im = Image.new('RGB', (960, 540), lesson['color'])
            draw = ImageDraw.Draw(im)
            def font(size): return ImageFont.truetype('C:/Windows/Fonts/msjh.ttc', size)
            draw.text((60,40), '回課   /   '+lesson['title'].split('：')[0], font=font(25), fill='#bbead2')
            draw.text((60,90), title, font=font(55), fill='white')
            draw.rounded_rectangle((56,210,904,464), radius=16, fill='#172a32')
            for row, line in enumerate(lines):
                draw.text((90,238+61*row), line, font=font(30), fill='#c9efd7' if row==0 else 'white')
            frame = folder / f'{index}.png'
            im.save(frame)
            clip = folder / f'{index}.mp4'
            subprocess.run([FFMPEG,'-v','error','-loop','1','-framerate','5','-i',str(frame),'-i',str(folder/f'{index}.wav'),
                            '-shortest','-c:v','libx264','-tune','stillimage','-pix_fmt','yuv420p','-c:a','aac','-b:a','40k',str(clip)],check=True)
            info = subprocess.run([FFMPEG,'-i',str(clip)],capture_output=True,text=True).stderr
            h,m,s = map(float,re.search(r'Duration: (\d+):(\d+):([\d.]+)',info).groups())
            length = 3600*h+60*m+s
            segments.append({'start':round(offset,2),'end':round(offset+length,2),'text':script})
            offset += length
        entry = folder / 'clips.txt'
        entry.write_text(''.join(f"file '{i}.mp4'\n" for i in range(len(segments))))
        subprocess.run([FFMPEG,'-v','error','-y','-f','concat','-safe','0','-i',str(entry),'-c','copy','-movflags','+faststart',str(ROOT/(lesson['id']+'.mp4'))],check=True)
        return segments

if __name__=='__main__':
    assets=json.loads((ROOT/'demo-lessons.json').read_text(encoding='utf8'))
    result={lesson['id']:run(lesson) for lesson in assets}
    (ROOT/'demo-segments.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf8')

