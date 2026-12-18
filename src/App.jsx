import React, { useEffect, useRef, useState } from "react";
import {
  Phone, Video, VideoOff, Mic, MicOff, Users, ShieldCheck, Sparkles,
  LogOut, ArrowRight, Copy, X, MessageCircle, AlertTriangle, UserRound,
  LockKeyhole, Radio, CheckCircle2
} from "lucide-react";
import {
  RecaptchaVerifier, signInWithPhoneNumber, onAuthStateChanged, signOut
} from "firebase/auth";
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot,
  orderBy, query, serverTimestamp, setDoc, updateDoc, where
} from "firebase/firestore";
import { auth, db, firebaseConfigured } from "./firebase.js";

const rtcConfig = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" }
  ]
};

function initials(value = "S") {
  return value.replace("+", "").slice(-2);
}

export default function App() {
  const [user, setUser] = useState(null);
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [confirmation, setConfirmation] = useState(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [notice, setNotice] = useState("");
  const [privateCode, setPrivateCode] = useState("");
  const [activeCall, setActiveCall] = useState(null);
  const [callStatus, setCallStatus] = useState("idle");
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [roomCode, setRoomCode] = useState("");
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const pcRef = useRef(null);
  const localStreamRef = useRef(null);
  const unsubSignalsRef = useRef(null);
  const seenSignals = useRef(new Set());
  const callRef = useRef(null);
  const matchedRef = useRef(false);

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, async (current) => {
      setUser(current);
      if (current && db) {
        await setDoc(doc(db, "users", current.uid), {
          uid: current.uid, phoneNumber: current.phoneNumber || "",
          lastSeen: serverTimestamp()
        }, { merge: true });
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (unsubSignalsRef.current) unsubSignalsRef.current();
      if (pcRef.current) pcRef.current.close();
      if (localStreamRef.current) localStreamRef.current.getTracks().forEach(t => t.stop());
    };
  }, []);

  const showNotice = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 4200);
  };

  async function sendOtp(e) {
    e.preventDefault();
    setAuthError("");
    if (!firebaseConfigured) return setAuthError("Firebase is not configured. Add your .env settings.");
    if (!phone.startsWith("+")) return setAuthError("Enter your phone number with country code, e.g. +919876543210.");
    setAuthBusy(true);
    try {
      if (!window.recaptchaVerifier) {
        window.recaptchaVerifier = new RecaptchaVerifier(auth, "recaptcha-container", { size: "invisible" });
      }
      const result = await signInWithPhoneNumber(auth, phone, window.recaptchaVerifier);
      setConfirmation(result);
      showNotice("Verification code sent.");
    } catch (err) {
      setAuthError(err.message || "Could not send OTP.");
      if (window.recaptchaVerifier) {
        window.recaptchaVerifier.clear();
        window.recaptchaVerifier = null;
      }
    } finally { setAuthBusy(false); }
  }

  async function verifyOtp(e) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      await confirmation.confirm(otp.trim());
      setConfirmation(null);
      setOtp("");
    } catch (err) { setAuthError("Invalid or expired code. Please try again."); }
    finally { setAuthBusy(false); }
  }

  async function getMedia() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Camera/microphone require HTTPS or localhost and a supported browser.");
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    localStreamRef.current = stream;
    if (localVideo.current) localVideo.current.srcObject = stream;
    return stream;
  }

  async function preparePeer(callId, caller) {
    const pc = new RTCPeerConnection(rtcConfig);
    pcRef.current = pc;
    const stream = localStreamRef.current || await getMedia();
    stream.getTracks().forEach(track => pc.addTrack(track, stream));
    pc.ontrack = (event) => {
      if (remoteVideo.current) remoteVideo.current.srcObject = event.streams[0];
      setCallStatus("connected");
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") setCallStatus("connected");
      if (["failed", "disconnected"].includes(pc.connectionState)) setCallStatus("reconnecting");
    };
    pc.onicecandidate = async (event) => {
      if (event.candidate && db) {
        await addDoc(collection(db, "calls", callId, "signals"), {
          from: user.uid, type: "candidate", candidate: event.candidate.toJSON(),
          createdAt: serverTimestamp()
        });
      }
    };
    const signalsQuery = query(collection(db, "calls", callId, "signals"), orderBy("createdAt"));
    unsubSignalsRef.current = onSnapshot(signalsQuery, async snapshot => {
      for (const change of snapshot.docChanges()) {
        if (change.type !== "added") continue;
        const signal = change.doc.data();
        if (signal.from === user.uid || seenSignals.current.has(change.doc.id)) continue;
        seenSignals.current.add(change.doc.id);
        try {
          if (signal.type === "offer" && !caller) {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await addDoc(collection(db, "calls", callId, "signals"), {
              from: user.uid, type: "answer", sdp: { type: answer.type, sdp: answer.sdp },
              createdAt: serverTimestamp()
            });
            await updateDoc(doc(db, "calls", callId), { status: "ringing" });
          } else if (signal.type === "answer" && caller && !pc.currentRemoteDescription) {
            await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          } else if (signal.type === "candidate" && signal.candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          }
        } catch (err) { console.warn("Signal processing:", err); }
      }
    });
    if (caller) {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await addDoc(collection(db, "calls", callId, "signals"), {
        from: user.uid, type: "offer", sdp: { type: offer.type, sdp: offer.sdp },
        createdAt: serverTimestamp()
      });
    }
  }

  async function enterCall(callId, caller, code = "") {
    setBusy(true);
    try {
      callRef.current = callId;
      setActiveCall({ id: callId, caller, code });
      setRoomCode(code);
      setCallStatus("connecting");
      await getMedia();
      await preparePeer(callId, caller);
    } catch (err) {
      showNotice(err.message || "Could not start camera.");
      await endCall(false);
    } finally { setBusy(false); }
  }

  async function createPrivateRoom() {
    if (!db || !user) return;
    setBusy(true);
    try {
      const code = Math.random().toString(36).slice(2, 8).toUpperCase();
      const ref = await addDoc(collection(db, "calls"), {
        callerId: user.uid, calleeId: "", mode: "private", code,
        status: "waiting", createdAt: serverTimestamp()
      });
      await enterCall(ref.id, true, code);
    } catch (err) { showNotice(err.message); setBusy(false); }
  }

  async function joinPrivateRoom() {
    if (!db || !user || !privateCode.trim()) return;
    setBusy(true);
    try {
      const q = query(collection(db, "calls"), where("code", "==", privateCode.trim().toUpperCase()), where("mode", "==", "private"), where("status", "==", "waiting"));
      const result = await getDocs(q);
      const match = result.docs.find(d => d.data().callerId !== user.uid);
      if (!match) throw new Error("Room not found or already in use. Check the code.");
      await updateDoc(match.ref, { calleeId: user.uid, status: "joining" });
      await enterCall(match.id, false, privateCode.trim().toUpperCase());
    } catch (err) { showNotice(err.message); setBusy(false); }
  }

  async function findRandomMatch() {
    if (!db || !user || matchedRef.current) return;
    setBusy(true);
    try {
      const ownQueueRef = doc(db, "waitingRoom", user.uid);
      await setDoc(ownQueueRef, { uid: user.uid, createdAt: serverTimestamp(), callId: null, matchedBy: null });

      const waiting = await getDocs(query(collection(db, "waitingRoom")));
      const other = waiting.docs.find(d =>
        d.id !== user.uid && !d.data().callId && !d.data().matchedBy
      );

      if (other) {
        const callDoc = await addDoc(collection(db, "calls"), {
          callerId: user.uid, calleeId: other.id, mode: "random",
          status: "waiting", createdAt: serverTimestamp()
        });
        let claimed = false;
        await runTransaction(db, async (transaction) => {
          const fresh = await transaction.get(other.ref);
          if (fresh.exists() && !fresh.data().callId && !fresh.data().matchedBy) {
            transaction.update(other.ref, { callId: callDoc.id, matchedBy: user.uid });
            claimed = true;
          }
        });
        if (!claimed) {
          await deleteDoc(callDoc).catch(() => {});
          throw new Error("That person was just matched. Please try again.");
        }
        await deleteDoc(ownQueueRef).catch(() => {});
        matchedRef.current = true;
        await enterCall(callDoc.id, true);
        return;
      }

      setBusy(false);
      showNotice("Searching for someone. Keep this page open.");
      let stop = () => {};
      stop = onSnapshot(ownQueueRef, async (snap) => {
        const data = snap.data();
        if (!data?.callId || matchedRef.current) return;
        matchedRef.current = true;
        stop();
        await deleteDoc(ownQueueRef).catch(() => {});
        await enterCall(data.callId, false);
      });
      window.setTimeout(() => {
        if (!matchedRef.current) {
          stop();
          deleteDoc(ownQueueRef).catch(() => {});
          showNotice("No match yet. Please try again.");
        }
      }, 45000);
    } catch (err) {
      showNotice(err.message || "Matchmaking failed.");
      setBusy(false);
    }
  }

  async function endCall(remove = true) {
    if (unsubSignalsRef.current) { unsubSignalsRef.current(); unsubSignalsRef.current = null; }
    if (pcRef.current) { pcRef.current.close(); pcRef.current = null; }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    if (localVideo.current) localVideo.current.srcObject = null;
    if (remoteVideo.current) remoteVideo.current.srcObject = null;
    if (remove && db && callRef.current) {
      await updateDoc(doc(db, "calls", callRef.current), { status: "ended" }).catch(() => {});
    }
    if (db && user) await deleteDoc(doc(db, "waitingRoom", user.uid)).catch(() => {});
    callRef.current = null;
    matchedRef.current = false;
    setActiveCall(null);
    setCallStatus("idle");
    setBusy(false);
  }

  function toggleTrack(kind) {
    const tracks = localStreamRef.current?.getTracks().filter(t => t.kind === kind) || [];
    tracks.forEach(track => { track.enabled = !track.enabled; });
    if (kind === "audio") setMicOn(v => !v);
    else setCameraOn(v => !v);
  }

  async function reportUser() {
    if (!db || !user || !activeCall) return;
    await addDoc(collection(db, "reports"), {
      reporterId: user.uid, callId: activeCall.id, reason: "User reported during call",
      createdAt: serverTimestamp()
    });
    showNotice("Report submitted. Thank you.");
  }

  if (!user) return (
    <main className="auth-shell">
      <div className="auth-glow glow-one" /><div className="auth-glow glow-two" />
      <section className="auth-card">
        <div className="brand-mark"><span>S</span></div>
        <div className="brand">SOKHI<span>.</span></div>
        <p className="tagline">Meet. Connect. Talk.</p>
        <div className="auth-heading">
          <h1>{confirmation ? "Verify your number" : "Your next hello starts here."}</h1>
          <p>{confirmation ? "Enter the 6-digit code sent to your phone." : "Sign in with your mobile number to meet people face to face."}</p>
        </div>
        {!firebaseConfigured && <div className="warning"><AlertTriangle size={17}/> Add Firebase settings to the <code>.env</code> file to enable sign-in.</div>}
        {authError && <div className="error">{authError}</div>}
        {confirmation ? (
          <form onSubmit={verifyOtp}>
            <label>Verification code</label>
            <input value={otp} onChange={e => setOtp(e.target.value)} placeholder="6-digit OTP" inputMode="numeric" maxLength={6}/>
            <button className="primary full" disabled={authBusy || otp.length < 6}>{authBusy ? "Verifying..." : "Verify and continue"} <ArrowRight size={18}/></button>
            <button type="button" className="text-button" onClick={() => {setConfirmation(null); setOtp("");}}>Change phone number</button>
          </form>
        ) : (
          <form onSubmit={sendOtp}>
            <label>Mobile number</label>
            <div className="phone-input"><Phone size={18}/><input value={phone} onChange={e => setPhone(e.target.value)} placeholder="+91 98765 43210" type="tel"/></div>
            <button className="primary full" disabled={authBusy || !firebaseConfigured}>{authBusy ? "Sending code..." : "Continue with phone"} <ArrowRight size={18}/></button>
          </form>
        )}
        <div id="recaptcha-container"/>
        <div className="auth-foot"><ShieldCheck size={15}/> Your number is used for secure sign-in.</div>
        <p className="legal">By continuing, you agree to our Terms and Privacy Policy.</p>
      </section>
    </main>
  );

  if (activeCall) return (
    <main className="call-page">
      <header className="topbar">
        <a className="brand small" href="#"><span className="brand-dot"/>SOKHI<span>.</span></a>
        <div className="call-pill"><i/> {callStatus === "connected" ? "Connected" : callStatus === "reconnecting" ? "Reconnecting" : "Connecting..."}</div>
        <button className="icon-btn" onClick={reportUser} title="Report user"><AlertTriangle size={18}/></button>
      </header>
      <section className="video-stage">
        <div className="remote-video">
          <video ref={remoteVideo} autoPlay playsInline/>
          <div className="video-placeholder"><div className="avatar large"><UserRound size={42}/></div><strong>{callStatus === "connected" ? "Connected" : "Waiting for the other person..."}</strong><span>Keep your camera ready</span></div>
          <div className="video-label"><span className="live-dot"/> LIVE</div>
        </div>
        <div className="local-video"><video ref={localVideo} autoPlay muted playsInline/><span>You</span></div>
      </section>
      <div className="call-info">
        <div><strong>{activeCall.code ? `Private room ${activeCall.code}` : "Random video chat"}</strong><span>Be kind. Respect everyone.</span></div>
        {activeCall.code && <button className="outline-btn" onClick={() => {navigator.clipboard?.writeText(activeCall.code); showNotice("Room code copied.");}}><Copy size={15}/> Copy code</button>}
      </div>
      <div className="call-controls">
        <button className={`control ${micOn ? "" : "off"}`} onClick={() => toggleTrack("audio")}>{micOn ? <Mic/> : <MicOff/>}<span>{micOn ? "Mute" : "Unmute"}</span></button>
        <button className={`control ${cameraOn ? "" : "off"}`} onClick={() => toggleTrack("video")}>{cameraOn ? <Video/> : <VideoOff/>}<span>{cameraOn ? "Camera" : "Camera off"}</span></button>
        <button className="hangup" onClick={() => endCall()}><Phone size={22}/><span>End call</span></button>
      </div>
      <div className="call-note"><ShieldCheck size={15}/> Never share passwords, payment details, or private information.</div>
      {notice && <div className="toast">{notice}</div>}
    </main>
  );

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#"><span className="brand-dot"/>SOKHI<span>.</span></a>
        <div className="side-label">MENU</div>
        <a className="side-link selected"><Video size={18}/> Discover</a>
        <a className="side-link" onClick={() => showNotice("Private rooms are available on the home screen.")}><LockKeyhole size={18}/> Private rooms</a>
        <div className="sidebar-bottom">
          <div className="safety-card"><ShieldCheck size={19}/><strong>Stay safe</strong><p>Be respectful. Block and report anyone who makes you uncomfortable.</p></div>
          <button className="side-link logout" onClick={() => signOut(auth)}><LogOut size={18}/> Sign out</button>
        </div>
      </aside>
      <section className="main-content">
        <header className="topbar">
          <div><span className="eyebrow">YOUR GLOBAL SOCIAL SPACE</span><h2>Discover people</h2></div>
          <div className="profile-chip"><div className="avatar">{initials(user.phoneNumber || "S")}</div><div><strong>My account</strong><span>{user.phoneNumber}</span></div></div>
        </header>
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-badge"><Sparkles size={14}/> YOUR WORLD, ONE HELLO AWAY</div>
            <h1>Good conversations<br/>start with <em>hello.</em></h1>
            <p>Meet people across the world, share a smile, and make a connection — one video call at a time.</p>
            <div className="hero-actions">
              <button className="primary" disabled={busy} onClick={findRandomMatch}><Radio size={18}/>{busy ? "Finding..." : "Start random call"}</button>
              <span className="secure-note"><ShieldCheck size={15}/> Private & secure sign-in</span>
            </div>
          </div>
          <div className="hero-art">
            <div className="orbit orbit-a"/><div className="orbit orbit-b"/>
            <div className="art-card card-back"><div className="art-person p2">✦</div><span>New connections</span></div>
            <div className="art-card card-front"><div className="art-person p1"><Video size={35}/></div><span>Face to face</span><small>Make it a moment.</small></div>
            <div className="float-icon f1"><MessageCircle size={20}/></div><div className="float-icon f2"><Sparkles size={19}/></div>
          </div>
        </section>
        <div className="section-title"><div><span className="eyebrow">CHOOSE YOUR WAY</span><h3>How do you want to connect?</h3></div><span className="online-tag"><i/> Ready to connect</span></div>
        <div className="feature-grid">
          <article className="feature-card random-card">
            <div className="feature-icon"><Radio size={22}/></div><span className="feature-kicker">MEET SOMEONE NEW</span><h3>Random video call</h3><p>Get paired with someone anywhere in the world who is ready to chat. Keep an open mind and say hello.</p>
            <button className="card-action" disabled={busy} onClick={findRandomMatch}>Find a match <ArrowRight size={17}/></button>
          </article>
          <article className="feature-card private-card">
            <div className="feature-icon"><LockKeyhole size={22}/></div><span className="feature-kicker">JUST THE TWO OF YOU</span><h3>Private video room</h3><p>Create a room and share its invite code, or join a room with a code from a friend.</p>
            <button className="card-action" disabled={busy} onClick={createPrivateRoom}>Create private room <ArrowRight size={17}/></button>
            <div className="join-row"><input value={privateCode} onChange={e => setPrivateCode(e.target.value.toUpperCase())} placeholder="Enter room code" maxLength={8}/><button onClick={joinPrivateRoom} disabled={busy || !privateCode.trim()}>Join</button></div>
          </article>
        </div>
        <div className="bottom-note"><ShieldCheck size={17}/><div><strong>A better chat starts with respect.</strong><span>Only connect with people you feel comfortable talking to. You can end any call at any time.</span></div></div>
        <footer>© {new Date().getFullYear()} SOKHI. Worldwide connections start here.</footer>
      </section>
      {notice && <div className="toast">{notice}</div>}
    </main>
  );
}
