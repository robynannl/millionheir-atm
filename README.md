# THE MILLIONHEIR'S ATM (Ability To Multiply)

A private, AI-guided experience for MILLIONHEIR members: The Expectation → The Extraction → The Expression → The Expansion, ending in a downloadable ATM Report with Three Winning Offers.

## How it works
- `public/` is the app members see (sign-in, welcome, conversation, report).
- `netlify/edge-functions/chat/index.js` checks the member passcode and talks to Claude. The API key never reaches the browser.
- `netlify/edge-functions/chat/prompt.js` holds the guide's instructions and question bank (edit this to refine the method).
- Members' conversations are saved only in their own browser. Nothing is stored on the server.

## Netlify settings (Site configuration → Environment variables)
| Key | Value |
| --- | --- |
| `ANTHROPIC_API_KEY` | Your Claude Console API key |
| `ATM_PASSCODE` | The member passcode you share inside MILLIONHEIR (not case-sensitive) |
| `IVOREY_API_TOKEN` | Ivorey Private Integration token (Settings → Private Integrations, with contact edit access). Each sign-in is added to Ivorey with the tag `millionheir atm`, which starts the ATM Welcome Sequence |
| `IVOREY_LOCATION_ID` | Optional. Ivorey sub-account ID; defaults to `JVSm1L9bFljXu1wiHwjb` |
| `IVOREY_WEBHOOK_URL` | Optional fallback when `IVOREY_API_TOKEN` isn't set: Inbound Webhook URL from an Ivorey workflow; each sign-in sends first name + email |
| `ATM_PUBLIC` | Optional. Set to `true` to open the app to everyone with no passcode |

Changing `ATM_PASSCODE` signs everyone out; they re-enter the new passcode and keep their progress.

## Easy edits
- Welcome video: paste an embed link into `public/config.js`.
- Brand serif: add `EditorsNote-Regular.woff2` and `EditorsNote-Italic.woff2` to `public/fonts/` (until then, Cormorant Garamond is used).
