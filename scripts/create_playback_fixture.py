"""Small authored media for repeatable browser playback tests; no user content."""
from pathlib import Path
import math,struct,wave
import av
root=Path(__file__).resolve().parents[1]/'fixtures/playback'
root.mkdir(exist_ok=True)
with av.open(str(root/'synthetic.mp4'),'w') as c:
    stream=c.add_stream('libx264',rate=10);stream.width=128;stream.height=96;stream.pix_fmt='yuv420p'
    for i in range(30):
        frame=av.VideoFrame(128,96,'yuv420p')
        for index,plane in enumerate(frame.planes):plane.update(bytes([40+i*3 if index==0 else 128])*plane.buffer_size)
        for packet in stream.encode(frame):c.mux(packet)
    for packet in stream.encode():c.mux(packet)
with wave.open(str(root/'synthetic.wav'),'wb') as w:
    w.setnchannels(1);w.setsampwidth(2);w.setframerate(24000)
    w.writeframes(b''.join(struct.pack('<h',int(1000*math.sin(i*math.tau*440/24000))) for i in range(24000*3)))
print('Authored video and audio fixtures ready')
