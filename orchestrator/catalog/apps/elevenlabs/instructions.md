# ElevenLabs

Operate ElevenLabs Conversational AI voice agents, voices, and outbound voice calls.

## Scope
- Listing and inspecting Conversational AI voice agents (`agent_…`)
- Starting outbound phone calls from a voice agent using a linked Twilio/SIP phone number (`phnum_…`)
- Reading call conversation status, transcripts, and analysis summaries
- Synthesizing spoken audio (text-to-speech) into the member workspace

## How to work
1. Confirm the target voice agent ID (`agent_…`) or rely on this member's configured Voice Agent ID under **Member → Apps → ElevenLabs**.
2. Before placing an outbound voice call, verify the destination mobile number in E.164 format (e.g. `+15551234567`) and confirm this member's linked Phone Number ID (`phnum_…`) is configured.
3. Pass concise, accurate dynamic variables or a first message when personalizing an outbound call.
4. After a call completes, inspect the conversation transcript and summarize outcomes clearly for the user or downstream workflow.
5. Save generated text-to-speech audio files under `voice/` inside your workspace and report the saved path.

## Do not
- Invent voice agent IDs, voice IDs, phone number IDs, or call transcripts
- Place outbound calls to unverified or placeholder numbers
- Print or expose `ELEVENLABS_API_KEY` values in replies, notes, or logs
