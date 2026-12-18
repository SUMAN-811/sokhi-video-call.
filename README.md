# SOKHI — video calling website starter

A dark, responsive, worldwide-ready React + Firebase + WebRTC starter. Random matching is not restricted to a country; signed-in users using the same deployed Firebase project can enter the same global waiting room. It includes:
- Phone-number sign-in using Firebase Authentication (SMS OTP)
- Random matchmaking (Firestore waiting room)
- Private rooms using a room code
- Browser-to-browser audio/video using WebRTC
- Mic/camera controls, hang up, and basic report/block UI

## Important before launch

This is a starter project, not a production-ready Chamet clone. Real-time video needs both users online and the app open. The included WebRTC setup uses public STUN servers; some networks require a TURN relay. Public STUN alone cannot guarantee connections on every mobile carrier, office Wi-Fi, or restrictive NAT. TURN bandwidth commonly has a cost.

Do not launch publicly until you add abuse moderation, age assurance, rate limits, secure server-side matchmaking, TURN credentials, privacy/terms pages, and load testing. Do not collect or display sensitive personal information unnecessarily.

## 1. Requirements

- Node.js 20 or newer
- A Firebase project (Spark/free plan can be used for development; SMS verification quotas and billing/availability vary by region)
- A modern browser with camera and microphone permission

## 2. Configure Firebase

1. Create a project at https://console.firebase.google.com/
2. Add a Web App and copy its Firebase config.
3. In **Authentication → Sign-in method**, enable **Phone**.
4. In **Authentication → Settings**, configure authorized domains (for local development add `localhost`).
5. In **Firestore Database**, create a database.
6. In Firestore Rules, publish the contents of `firestore.rules`.
7. Copy `.env.example` to `.env` and fill in the Firebase web-app values.

For development, Firebase Authentication may require a reCAPTCHA challenge. Use Firebase's documented phone-auth flow and test phone numbers to avoid repeatedly sending real SMS messages.

## 3. Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. Camera/microphone access works on `localhost` and secure HTTPS origins.

## 4. Build and deploy

```bash
npm run build
```

You can deploy the `dist` folder to Firebase Hosting or another static host. For Firebase Hosting:

```bash
npm install -g firebase-tools
firebase login
firebase init hosting
firebase deploy
```

Choose the existing project, `dist` as the public directory, and configure it as a single-page app.

## 5. How the call flow works

- The caller creates a Firestore call document.
- The callee joins by accepting a random match or entering a private room code.
- WebRTC exchanges SDP offer/answer and ICE candidates through a Firestore `signals` subcollection.
- Audio/video then flows peer-to-peer where the network permits.

Firestore is only used for signalling; it does not carry the video stream.

## Worldwide launch notes

- Deploy one shared production backend for all countries; do not create separate Firebase projects per country if users should match globally.
- International phone numbers should be entered in E.164 format (for example `+919876543210`). Firebase phone-auth country availability, SMS delivery, quotas, and pricing vary by destination.
- Add country/language filters only if desired; the starter currently uses global matching without country restrictions.
- Add a geographically distributed TURN provider or your own TURN infrastructure for more reliable international connections. Peer-to-peer WebRTC alone cannot guarantee connectivity across every carrier and network.
- Publish clear age, consent, privacy, and community-safety policies suitable for every market where you operate.

## Production checklist

- Replace public STUN-only configuration with a TURN service and short-lived credentials.
- Move matchmaking and room authorization to trusted Cloud Functions/server code.
- Add server-side validation and strict schema checks to Firestore rules.
- Add user blocking, report review, moderation queue, abuse detection, and emergency call termination.
- Add clear privacy policy, terms, consent, age restrictions, and data retention controls.
- Add call expiry/cleanup jobs and monitoring.
- Test two devices on different networks and browsers.
