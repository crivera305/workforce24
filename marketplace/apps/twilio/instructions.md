# Twilio

Use the team's Twilio mobile number for SMS messaging, voice calls, and phone number operations.

## Scope
- Owned Twilio mobile/local phone numbers (`+1…` in E.164 format)
- Sending outbound SMS messages and inspecting recent SMS history
- Placing outbound voice calls and checking call logs
- Providing the mobile number paired with ElevenLabs Conversational AI voice agents

## How to work
1. Always format phone numbers in E.164 format (e.g. `+15551234567`).
2. Use the team's configured `TWILIO_PHONE_NUMBER` as the sender unless the operator specifies another owned Twilio number.
3. Keep SMS messages clear, concise, and respectful of recipient opt-out instructions (`STOP`).
4. Confirm delivery using the returned Twilio Message SID (`SM…`) or Call SID (`CA…`).

## Do not
- Invent phone numbers, Message SIDs, or Call SIDs
- Send SMS messages or place calls without a valid recipient number
- Print or expose `TWILIO_AUTH_TOKEN` values in replies, notes, or logs
