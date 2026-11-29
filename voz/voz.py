"""voz.py — sidecar de voz do Orbe.

Protocolo: JSON por linha.
  stdin  (comandos): {"cmd":"wake"} | {"cmd":"listen","timeout":6} | {"cmd":"off"}
                     {"cmd":"say","id":1,"text":"..."} | {"cmd":"quit"}
  stdout (eventos):  {"ev":"ready"} | {"ev":"wake"} | {"ev":"level","v":0.3}
                     {"ev":"speech"} (começou a falar) | {"ev":"text","text":"..."}
                     {"ev":"audio","id":1,"b64":"..."} (mp3) | {"ev":"error","msg":"..."}

Modos do microfone:
  wake   -> Vosk com gramática restrita, só reage aos nomes de ativação (ORBE_NOMES), com ou sem "fala"
  listen -> grava uma fala até ~0,8 s de silêncio e transcreve com faster-whisper
  off    -> microfone ignorado (ex.: enquanto o Orbe fala, para não ouvir a si mesmo)
"""
import asyncio, base64, json, os, re, sys, threading, time, unicodedata

import numpy as np
import sounddevice as sd

BASE = os.path.dirname(os.path.abspath(__file__))
MODELOS = os.environ.get("ORBE_MODELOS") or os.path.join(BASE, "modelos")
SR = 16000
BLOCK = 480                     # 30 ms
VOZ = os.environ.get("ORBE_VOZ", "pt-BR-AntonioNeural")
TERMOS = os.environ.get("ORBE_TERMOS", "Claude, Chrome")
# nomes que chamam o Orbe (cada um sozinho ou com "fala" antes). Precisam existir no vocabulário do Vosk pt.
NOMES = [n.strip().lower() for n in os.environ.get("ORBE_NOMES", "claudinho,orbe").split(",") if n.strip()]

def _norm(s):
    return re.sub(r"[^a-z]", "", unicodedata.normalize("NFD", s.lower()).encode("ascii", "ignore").decode())

# limiar para atender direto; nome curto (orbe) confunde mais, exige mais
def _limiar(nome, com_fala):
    curto = len(nome) <= 5
    return (0.8 if curto else 0.75) if com_fala else (0.9 if curto else 0.85)

# frases "isca": dão ao Vosk alternativas para não forçar qualquer fala num nome.
# (testado em 29/11/2026: "sobre", "obra", "ordem", "orla", "forte" deixaram de virar "orbe")
ISCAS = ["fala", "fala comigo", "fala cara", "claro", "sobre", "obra", "ordem", "orla", "forte", "corpo", "norte", "porque"]
GRAMATICA = list(dict.fromkeys([*NOMES, *("fala " + n for n in NOMES), *ISCAS, "[unk]"]))

# alucinações típicas do Whisper em ruído/silêncio (não são fala do usuário)
_ALUCINA = re.compile(r"^(obrigad[oa]|tchau|legenda|legendas|inscreva|amara|\.+|,|e aí|hmm+|ah+|uh+|um+|música|\[.*\]|\(.*\))[\s.!?,]*$", re.I)
def _fala_real(t):
    t = (t or "").strip()
    return len(t) >= 3 and not _ALUCINA.match(t) and not re.search(r"legendas? (pela|por)|amara\.org|inscreva-se", t, re.I)

out_lock = threading.Lock()
def emit(**ev):
    with out_lock:
        sys.stdout.write(json.dumps(ev, ensure_ascii=False) + "\n")
        sys.stdout.flush()

def log(*a):
    print(*a, file=sys.stderr, flush=True)


class Voz:
    def __init__(self, loop):
        self.loop = loop
        self.mode = "off"
        self.audio_q: asyncio.Queue = asyncio.Queue()
        self.vosk = None
        self.whisper = None
        self.listen_task = None
        self.vocab = ""              # vocabulário aprendido (vem do aprendiz)
        import collections
        self.ring = collections.deque(maxlen=100)  # ~3 s de áudio (o preroll usa só o último ~1 s)
        self.conferindo = False

    # ---------- modelos ----------
    def load(self):
        import vosk
        vosk.SetLogLevel(-1)
        m = vosk.Model(os.path.join(MODELOS, "vosk-model-small-pt-0.3"))
        self.vosk_model = m
        self._new_vosk()
        from faster_whisper import WhisperModel
        self.whisper = WhisperModel("small", device="cpu", compute_type="int8",
                                    download_root=os.path.join(MODELOS, "whisper"))

    def _new_vosk(self):
        import vosk
        self.vosk = vosk.KaldiRecognizer(self.vosk_model, SR, json.dumps(GRAMATICA, ensure_ascii=False))
        self.vosk.SetWords(True)

    # ---------- microfone ----------
    def _cb(self, indata, frames, t, status):
        self.loop.call_soon_threadsafe(self.audio_q.put_nowait, bytes(indata))

    async def mic_loop(self):
        with sd.RawInputStream(samplerate=SR, blocksize=BLOCK, channels=1, dtype="int16", callback=self._cb):
            while True:
                blk = await self.audio_q.get()
                self.ring.append(blk)          # último ~1 s, para não perder o começo numa interrupção
                if self.mode == "wake":
                    self._wake(blk)
                elif self.mode == "listen" and self.listen_buf is not None:
                    self.listen_buf.append(blk)

    def _wake(self, blk):
        if self.vosk.AcceptWaveform(blk):
            r = json.loads(self.vosk.Result())
            words = r.get("result", [])
            text = r.get("text", "")
            if text:
                log("wake ouviu:", text, [round(w.get("conf", 0), 2) for w in words])
            # "fala <nome>" ou só "<nome>" (filtros de microfone às vezes cortam o começo da fala)
            conf = min((w.get("conf", 0) for w in words), default=0)
            com_fala = text.startswith("fala ")
            nome = text[5:] if com_fala else text
            if nome in NOMES and conf >= _limiar(nome, com_fala):
                log("wake:", words)
                self.mode = "off"
                self._new_vosk()
                emit(ev="wake")
            elif (nome in NOMES or text == "fala") and conf >= 0.5 and not self.conferindo:
                # duvidoso: o 1º chamado depois de silêncio vem cortado pelo filtro do microfone
                # (0,63–0,83 em testes reais, sempre chamada real). Confere com o Whisper em vez de descartar.
                # "fala" sozinho: o nome pode ter sido cortado; confere todos.
                self.conferindo = True
                audio = np.concatenate([np.frombuffer(b, dtype=np.int16) for b in self.ring]).astype(np.float32) / 32768.0
                asyncio.get_running_loop().create_task(self._conferir(audio, [nome] if nome in NOMES else NOMES))
        else:
            p = json.loads(self.vosk.PartialResult()).get("partial", "")
            if len(p) > 40:          # partial longo demais = conversa de fundo; zera
                self._new_vosk()

    def _transcrever_curto(self, audio, dica):
        # com o nome como dica no prompt o Whisper acerta o nome e não o inventa em falas parecidas ou silêncio
        segs, _ = self.whisper.transcribe(audio, language="pt", beam_size=1, vad_filter=False,
                                          condition_on_previous_text=False, initial_prompt=dica)
        return " ".join(s.text.strip() for s in segs).strip()

    async def _conferir(self, audio, nomes):
        try:
            t = await asyncio.to_thread(self._transcrever_curto, audio, ", ".join(n.title() for n in nomes) + ".")
            ok = any(_norm(n) in _norm(t) for n in nomes)
            log("wake conferido pelo whisper:", repr(t), "→", "aceito" if ok else "recusado")
            if ok and self.mode == "wake":
                self.mode = "off"
                self._new_vosk()
                emit(ev="wake")
        except Exception as e:
            log("wake conferir erro:", e)
        finally:
            self.conferindo = False

    # ---------- escuta de uma fala ----------
    async def listen(self, timeout=6.0, max_len=25.0, silence_end=800, preroll=False):
        """Grava até silêncio. VAD por energia com piso de ruído adaptativo.
        preroll: o usuário já começou a falar (interrupção) — inclui o último ~1 s e já conta como fala."""
        self.listen_buf = []
        self.mode = "listen"
        noise = 120.0
        started = bool(preroll)
        speech_ms = 0
        silence_ms = 0
        t0 = time.monotonic()
        idx = 0
        frames = [np.frombuffer(b, dtype=np.int16).astype(np.float32) for b in list(self.ring)[-34:]] if preroll else []
        if preroll:
            emit(ev="speech")
        while True:
            await asyncio.sleep(0.03)
            while idx < len(self.listen_buf):
                blk = np.frombuffer(self.listen_buf[idx], dtype=np.int16).astype(np.float32)
                idx += 1
                frames.append(blk)
                rms = float(np.sqrt(np.mean(blk * blk)) + 1e-6)
                if not started:
                    noise = 0.95 * noise + 0.05 * rms
                thr = max(noise * 2.8, 350.0)
                emit(ev="level", v=round(min(1.0, rms / 6000.0) ** 0.6, 3))
                if rms > thr:
                    speech_ms += 30; silence_ms = 0
                    if not started and speech_ms >= 120:
                        started = True
                        emit(ev="speech")
                else:
                    silence_ms += 30
                    if not started:
                        speech_ms = max(0, speech_ms - 30)
            el = time.monotonic() - t0
            if self.mode != "listen":
                self.listen_buf = None
                return None
            if not started and el > timeout:
                break
            if started and (silence_ms >= silence_end or el > max_len):
                break
        self.mode = "off"
        self.listen_buf = None
        emit(ev="level", v=0)
        if not started:
            # Escuta "vazia" pelo VAD de energia. Com ruído alto (chuva, ventilador) a voz não passa
            # de ruído×2,8 e o pedido era perdido. Em vez de descartar, o Whisper (com o VAD Silero
            # dele) confere o áudio: se tiver fala de verdade, vale.
            pico = max((float(np.sqrt(np.mean(f * f))) for f in frames), default=0.0)
            log(f"escuta vazia: ruído={noise:.0f} pico={pico:.0f} limiar={max(noise * 2.8, 350.0):.0f}")
            if not frames or pico < noise * 1.3:
                return ""
            audio = np.concatenate(frames) / 32768.0
            text = await asyncio.to_thread(self._transcribe, audio)
            if not _fala_real(text):
                log("escuta vazia conferida pelo whisper: nada", repr(text))
                return ""
            log("escuta vazia conferida pelo whisper: FALA", repr(text))
            return text
        audio = np.concatenate(frames) / 32768.0
        text = await asyncio.to_thread(self._transcribe, audio)
        return text

    def _transcribe(self, audio):
        termos = TERMOS
        if self.vocab:
            termos = self.vocab + ", " + termos
        segs, _ = self.whisper.transcribe(
            audio, language="pt", beam_size=1, vad_filter=True,
            initial_prompt=f"Conversa com o {NOMES[0].title() if NOMES else 'Claude'}. Termos: {termos[:600]}.")
        return " ".join(s.text.strip() for s in segs).strip()

    async def run_listen(self, timeout, max_len=25.0, silence_end=800, preroll=False):
        try:
            text = await self.listen(timeout=timeout, max_len=max_len, silence_end=silence_end, preroll=preroll)
            if text is not None:
                emit(ev="text", text=text)
        except Exception as e:
            emit(ev="error", msg=f"listen: {e}")

    # ---------- TTS ----------
    async def say(self, id_, text):
        import edge_tts
        try:
            buf = bytearray()
            c = edge_tts.Communicate(text, VOZ, rate="+6%")
            async for ch in c.stream():
                if ch["type"] == "audio":
                    buf += ch["data"]
            emit(ev="audio", id=id_, b64=base64.b64encode(bytes(buf)).decode())
        except Exception as e:
            emit(ev="error", msg=f"tts: {e}", id=id_)
            emit(ev="audio", id=id_, b64="")

    # ---------- comandos ----------
    async def handle(self, msg):
        cmd = msg.get("cmd")
        if cmd == "wake":
            self._new_vosk(); self.mode = "wake"
        elif cmd == "off":
            self.mode = "off"
        elif cmd == "listen":
            self.mode = "off"
            if self.listen_task and not self.listen_task.done():
                await asyncio.sleep(0.05)
            self.listen_task = asyncio.create_task(self.run_listen(
                float(msg.get("timeout", 6)), float(msg.get("max", 25)), int(msg.get("silence", 800)),
                bool(msg.get("preroll", False))))
        elif cmd == "say":
            asyncio.create_task(self.say(msg.get("id"), msg.get("text", "")))
        elif cmd == "vocab":
            self.vocab = str(msg.get("text", ""))[:500]
        elif cmd == "quit":
            os._exit(0)


async def main():
    loop = asyncio.get_running_loop()
    v = Voz(loop)
    await asyncio.to_thread(v.load)
    v.listen_buf = None
    cmd_q: asyncio.Queue = asyncio.Queue()

    def reader():
        for line in sys.stdin:
            line = line.strip()
            if line:
                try: loop.call_soon_threadsafe(cmd_q.put_nowait, json.loads(line))
                except Exception as e: log("cmd inválido:", e)
        os._exit(0)                 # app fechou o stdin -> encerra
    threading.Thread(target=reader, daemon=True).start()

    asyncio.create_task(v.mic_loop())
    emit(ev="ready")
    while True:
        await v.handle(await cmd_q.get())

if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdin.reconfigure(encoding="utf-8")
    except Exception:
        pass
    asyncio.run(main())
