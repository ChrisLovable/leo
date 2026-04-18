# Leo

Mobile-first dictation and AI writing assistant (multi-language), using browser speech recognition and/or ElevenLabs STT, plus OpenAI for layouts like email, WhatsApp, and letter.

## What It Does

- Three tabs (legacy harness):
  - `Leo` plain dictation flow
  - `Epos` for dictation + "Skryf epos"
  - `Antwoord` for context + question + AI answer + refine
- Large buttons and large text for quick use on cellphone.
- Language toggle (`Afr` / `Eng`) for STT and AI prompt tone.

## Quick Start (Local)

1. Install dependencies:

```bash
npm install
```

2. Create `.env` in project root:

```env
ELEVENLABS_API_KEY=your_key_here
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=gpt-4o-mini
```

3. Start app + API:

```bash
npm run dev
```

4. Open: `http://localhost:3000`

## API Endpoints

- `POST /api/transcribe?lang=af|en` - ElevenLabs speech-to-text.
- `POST /api/ai/email` - convert notes into an email.
- `POST /api/ai/answer` - answer using context + question.
- `POST /api/ai/refine` - improve existing answer.

## Browser Notes

- Best support: Chrome on Android, Chrome desktop.
- Some browsers do not support `SpeechRecognition` / `webkitSpeechRecognition`.
- HTTPS is recommended for best microphone permission behavior.

## File Layout

- `index.html` - app layout and controls.
- `styles.css` - mobile-first premium dark UI.
- `app.js` - tab logic, recording flow, AI actions.
- `api.js` - browser API client.
- `server.js` - ElevenLabs STT + OpenAI actions.

## Notes

- OpenAI and ElevenLabs keys stay on server only.
