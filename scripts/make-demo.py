from pathlib import Path
import json, subprocess, wave, tempfile
from PIL import Image,ImageDraw,ImageFont
import imageio_ffmpeg
ROOT=Path(__file__).resolve().parents[1]/'demo'
lessons=json.loads((ROOT/'lesson.json').read_text(encoding='utf8'))
ff=imageio_ffmpeg.get_ffmpeg_exe()
segments=[]
with tempfile.TemporaryDirectory() as td:
    d=Path(td)
    ps="""Add-Type -AssemblyName System.Speech
$s=New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female,[System.Speech.Synthesis.VoiceAge]::Adult,0,[Globalization.CultureInfo]::GetCultureInfo('zh-TW'))
$s.Rate=1
$parts=Get-Content -Raw -Encoding UTF8 'lesson.json' | ConvertFrom-Json
$i=0
foreach ($part in $parts) { $s.SetOutputToWaveFile((Join-Path $env:ECHO_AUDIO_DIR "$i.wav")); $s.Speak($part[1]); $s.SetOutputToNull(); $i++ }
$s.Dispose()
"""
    import os,base64
    subprocess.run(['powershell','-NoProfile','-EncodedCommand',base64.b64encode(ps.encode('utf-16le')).decode()],env={**os.environ,'ECHO_AUDIO_DIR':td},cwd=ROOT,check=True)
    offset=0.
    for i,(title,spoken,heading,*rows) in enumerate(lessons):
        f=lambda n: ImageFont.truetype('C:/Windows/Fonts/msjh.ttc',n)
        im=Image.new('RGB',(960,540),'#102f39')
        draw=ImageDraw.Draw(im)
        draw.text((55,40),'回課   /   資料庫入門',font=f(24),fill='#a8ebcb')
        draw.text((55,92),title,font=f(50),fill='white')
        draw.rounded_rectangle((55,206,905,474),radius=16,fill='#1f434d')
        for j,t in enumerate([heading]+rows):
            draw.text((85,225+57*j),t,font=f(28),fill='#a8ebcb' if j==0 else '#ffffff')
        im.save(d/f'{i}.png')
        with wave.open(str(d/f'{i}.wav')) as wav: duration=wav.getnframes()/wav.getframerate()
        subprocess.run([ff,'-loglevel','error','-loop','1','-framerate','5','-i',str(d/f'{i}.png'),'-i',str(d/f'{i}.wav'),'-t',str(duration),'-c:v','libx264','-tune','stillimage','-pix_fmt','yuv420p','-c:a','aac','-b:a','48k',str(d/f'{i}.mp4')],check=True)
        import re
        probe=subprocess.run([ff,'-i',str(d/f'{i}.mp4')],capture_output=True,text=True)
        h,m,s=map(float,re.search(r'Duration: (\d+):(\d+):([\d.]+)',probe.stderr).groups())
        length=h*3600+m*60+s
        segments.append(dict(start=round(offset,2),end=round(offset+length,2),text=spoken))
        offset+=length
    (d/'list.txt').write_text(''.join(f"file '{i}.mp4'\n" for i in range(len(lessons))))
    subprocess.run([ff,'-loglevel','error','-y','-f','concat','-safe','0','-i',str(d/'list.txt'),'-c','copy','-movflags','+faststart',str(ROOT/'demo.mp4')],check=True)
(ROOT/'segments.json').write_text(json.dumps(segments,ensure_ascii=False,indent=2),encoding='utf8')

