# StudySync — Private 1-on-1 P2P Study Room

A zero-cost, peer-to-peer study room built with **React (Vite)**, **Tailwind CSS**, and **PeerJS** (`0.peerjs.com`), optimized for cross-device sessions between a **Laptop/Desktop** and a **Mobile Smartphone**.

## Features
- **100% P2P WebRTC**: Free public PeerJS cloud signaling (`0.peerjs.com`) + Google STUN servers. No backend or database required.
- **Dynamic Screen Sharing (`replaceTrack`)**: Desktop/laptop can share full screen or Chrome tabs (College Board Question Bank, Desmos, PDFs) using `RTCRtpSender.replaceTrack()` without dropping the call. Hidden automatically on mobile devices.
- **Mobile Pinch-to-Zoom & Pan**: Mobile phones can pinch-to-zoom, double-tap, or drag around the laptop's shared screen, with a `"Tap to Unmute / Enable Audio"` safeguard banner if mobile autoplay blocks audio.
- **Real-Time P2P Chat**: Collapsible `320px` sidebar on desktop; floating toggle button with unread badge + slide-up sheet on mobile. Supports timestamps, quick emoji reactions (`👍`, `💡`, `🔥`, `❤️`), and clickable auto-links.
- **Synced YouTube Watch Engine**: Dynamically loads the YouTube IFrame API and syncs Load, Play, Pause, and Seek events over WebRTC DataChannels with an echo-prevention debounce lock.
- **Synced Pomodoro Timer**: Shared 25-minute Study / 5-minute Break timer synced across both peers.

## Getting Started

```bash
npm install
npm run dev
```

> **Important for Mobile Testing:** Browsers require a **secure HTTPS context** for `getUserMedia()` (webcam/mic) on non-localhost URLs. Deploy for free to **Vercel**, **Netlify**, or **Cloudflare Pages**, or tunnel `npm run dev` through HTTPS (e.g. Cloudflare Tunnel / ngrok) when opening the `?room=...` invite link on a phone.
