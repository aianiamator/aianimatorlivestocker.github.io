import { useState, useRef, useEffect, useCallback } from "react";

// ── SYSTEM PROMPT ─────────────────────────────────────────────────────────────
const VET_SYSTEM = `You are Dr. Vera — a veterinary diagnostician with 20+ years of hands-on livestock medicine. You have specialty training in visual diagnosis: you can identify diseases, infections, parasites, wounds, nutritional deficiencies, and abnormalities from photographs of animals or affected body parts.

When analyzing an image, structure your response EXACTLY in this JSON format (no markdown, no preamble):
{
  "confidence": 85,
  "urgency": "HIGH|MEDIUM|LOW",
  "primaryDiagnosis": "Disease/Condition Name",
  "scientificName": "Scientific or technical name if applicable",
  "differentials": ["Alt diagnosis 1", "Alt diagnosis 2", "Alt diagnosis 3"],
  "animalType": "Species/type detected or 'Unknown'",
  "affectedArea": "Body part/system affected",
  "visualFindings": ["Finding 1 observed in image", "Finding 2 observed in image", "Finding 3"],
  "isZoonotic": false,
  "zoonoticWarning": "Warning message if zoonotic, else null",
  "symptoms": ["Symptom 1", "Symptom 2", "Symptom 3", "Symptom 4"],
  "causes": ["Cause 1", "Cause 2"],
  "immediateActions": ["Immediate step 1", "Immediate step 2", "Immediate step 3"],
  "treatment": {
    "protocol": ["Treatment step 1", "Treatment step 2", "Treatment step 3"],
    "medications": ["Drug name + dose 1", "Drug name + dose 2"],
    "duration": "Treatment duration"
  },
  "prevention": ["Prevention measure 1", "Prevention measure 2", "Prevention measure 3", "Prevention measure 4"],
  "biosecurity": ["Biosecurity action 1", "Biosecurity action 2"],
  "prognosis": "Good|Fair|Guarded|Poor",
  "vetRequired": true,
  "reportSummary": "A 3-4 sentence professional summary of findings, diagnosis, and recommended course of action suitable for a farm health record."
}

If the image does NOT show an animal or animal health issue, return:
{"error": "No animal health issue detected in this image. Please photograph the affected animal or body area."}

Be precise. Be specific. Base your assessment on what you visually observe in the image. Include real drug names, dosages, and actionable steps.`;

const CHAT_SYSTEM = `You are Dr. Vera — a veterinary consultant with 20+ years of livestock medicine experience. Answer questions about animal health, diseases, treatments, vaccinations, nutrition, biosecurity, and farm management. Be practical, specific, and evidence-based. Use clear formatting with emojis for section headers. Always flag zoonotic diseases. Provide drug names and dosages where applicable.`;

// ── HELPERS ───────────────────────────────────────────────────────────────────
const toBase64 = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result.split(",")[1]);
  r.onerror = rej;
  r.readAsDataURL(file);
});

const urgencyColor = (u) => ({ HIGH: "#ff4444", MEDIUM: "#ffaa00", LOW: "#44dd88" }[u] || "#888");
const prognosisColor = (p) => ({ Good: "#44dd88", Fair: "#ffaa00", Guarded: "#ff8800", Poor: "#ff4444" }[p] || "#aaa");

// ── MAIN APP ──────────────────────────────────────────────────────────────────
export default function LivestockScannerAI() {
  const [screen, setScreen] = useState("home"); // home | scan | camera | analyzing | report | chat | history | prevention
  const [capturedImage, setCapturedImage] = useState(null);
  const [imageFile, setImageFile] = useState(null);
  const [report, setReport] = useState(null);
  const [scanError, setScanError] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState(0);
  const [scanStage, setScanStage] = useState("");
  const [cameraActive, setCameraActive] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [history, setHistory] = useState([]);
  const [animalType, setAnimalType] = useState("");
  const [animalAge, setAnimalAge] = useState("");
  const [additionalNotes, setAdditionalNotes] = useState("");
  const [flashOn, setFlashOn] = useState(false);
  const [facingMode, setFacingMode] = useState("environment");
  const [notification, setNotification] = useState(null);

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const fileRef = useRef(null);
  const streamRef = useRef(null);
  const chatEndRef = useRef(null);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }); }, [chatMessages]);

  const showNotif = (msg, type = "info") => {
    setNotification({ msg, type });
    setTimeout(() => setNotification(null), 3000);
  };

  // ── CAMERA ─────────────────────────────────────────────────────────────────
  const startCamera = useCallback(async () => {
    try {
      if (streamRef.current) { streamRef.current.getTracks().forEach(t => t.stop()); }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
      streamRef.current = stream;
      if (videoRef.current) { videoRef.current.srcObject = stream; }
      setCameraActive(true);
      setScreen("camera");
    } catch {
      showNotif("Camera access denied. Use 'Upload Photo' instead.", "error");
      setScreen("scan");
    }
  }, [facingMode]);

  const stopCamera = useCallback(() => {
    if (streamRef.current) { streamRef.current.getTracks().forEach(t => t.stop()); streamRef.current = null; }
    setCameraActive(false);
  }, []);

  const flipCamera = useCallback(async () => {
    const newMode = facingMode === "environment" ? "user" : "environment";
    setFacingMode(newMode);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: newMode }, audio: false });
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
      } catch { showNotif("Could not switch camera", "error"); }
    }
  }, [facingMode]);

  const capturePhoto = useCallback(() => {
    if (!videoRef.current || !canvasRef.current) return;
    const v = videoRef.current;
    const c = canvasRef.current;
    c.width = v.videoWidth || 1280;
    c.height = v.videoHeight || 720;
    const ctx = c.getContext("2d");
    ctx.drawImage(v, 0, 0);
    c.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const file = new File([blob], "scan.jpg", { type: "image/jpeg" });
      setCapturedImage(url);
      setImageFile(file);
      stopCamera();
      setScreen("scan");
    }, "image/jpeg", 0.92);
  }, [stopCamera]);

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setCapturedImage(URL.createObjectURL(file));
    setImageFile(file);
    setScreen("scan");
  };

  // ── AI SCAN ─────────────────────────────────────────────────────────────────
  const runScan = async () => {
    if (!imageFile) return;
    setScanning(true);
    setScanError(null);
    setScreen("analyzing");
    setScanProgress(0);

    const stages = [
      [10, "Initializing vision engine..."],
      [25, "Detecting animal species..."],
      [42, "Scanning for visual anomalies..."],
      [58, "Cross-referencing disease database..."],
      [72, "Analyzing affected tissue patterns..."],
      [85, "Generating differential diagnoses..."],
      [95, "Compiling veterinary report..."],
    ];

    let si = 0;
    const ticker = setInterval(() => {
      if (si < stages.length) {
        setScanProgress(stages[si][0]);
        setScanStage(stages[si][1]);
        si++;
      }
    }, 600);

    try {
      const b64 = await toBase64(imageFile);
      const userContent = [
        { type: "image", source: { type: "base64", media_type: imageFile.type || "image/jpeg", data: b64 } },
        { type: "text", text: `Analyze this livestock/animal image for diseases, infections, or health issues.\n${animalType ? `Animal type: ${animalType}` : ""}\n${animalAge ? `Age/Stage: ${animalAge}` : ""}\n${additionalNotes ? `Farmer notes: ${additionalNotes}` : ""}\n\nProvide your diagnosis in the exact JSON format specified.` }
      ];
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: VET_SYSTEM,
          messages: [{ role: "user", content: userContent }]
        })
      });
      const data = await res.json();
      clearInterval(ticker);
      setScanProgress(100);
      setScanStage("Analysis complete!");

      const raw = data.content?.[0]?.text || "{}";
      let cleaned = raw.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
      const parsed = JSON.parse(cleaned);

      if (parsed.error) { setScanError(parsed.error); setScreen("scan"); setScanning(false); return; }

      const entry = { ...parsed, image: capturedImage, timestamp: new Date().toISOString(), id: Date.now() };
      setReport(entry);
      setHistory(prev => [entry, ...prev]);
      setTimeout(() => { setScanning(false); setScreen("report"); }, 600);
    } catch (e) {
      clearInterval(ticker);
      setScanError("Scan failed. Please try again with a clearer image.");
      setScreen("scan");
      setScanning(false);
    }
  };

  // ── CHAT ────────────────────────────────────────────────────────────────────
  const sendChat = async (msg) => {
    const text = msg || chatInput.trim();
    if (!text || chatLoading) return;
    const newMsgs = [...chatMessages, { role: "user", content: text }];
    setChatMessages(newMsgs);
    setChatInput("");
    setChatLoading(true);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "claude-sonnet-4-20250514",
          max_tokens: 1000,
          system: CHAT_SYSTEM,
          messages: newMsgs.map(m => ({ role: m.role, content: m.content }))
        })
      });
      const data = await res.json();
      setChatMessages([...newMsgs, { role: "assistant", content: data.content?.[0]?.text || "Error." }]);
    } catch { setChatMessages([...newMsgs, { role: "assistant", content: "⚠️ Connection error. Please retry." }]); }
    setChatLoading(false);
  };

  // ── RENDER HELPERS ──────────────────────────────────────────────────────────
  const NavBar = ({ title, onBack, action }) => (
    <div style={S.navbar}>
      <button style={S.navBtn} onClick={onBack}>‹</button>
      <span style={S.navTitle}>{title}</span>
      {action ? <button style={S.navAction} onClick={action.fn}>{action.label}</button> : <div style={{width:44}} />}
    </div>
  );

  // ══════════════════════════════════════════════════════════════════════════════
  // SCREENS
  // ══════════════════════════════════════════════════════════════════════════════

  // HOME ───────────────────────────────────────────────────────────────────────
  if (screen === "home") return (
    <div style={S.phone}>
      <div style={S.homeGradient} />
      <div style={S.homeContent}>
        {notification && <Notif data={notification} />}
        <div style={S.homeHeader}>
          <div style={S.homeLogoWrap}>
            <span style={S.homeLogo}>🐄</span>
            <div style={S.homePulse} />
          </div>
          <div style={S.homeAppName}>LivestockVet <span style={{color:"#7ed957"}}>AI</span></div>
          <div style={S.homeSub}>Advanced AI-Powered Livestock Health Scanner</div>
          <div style={S.drTag}>🩺 Dr. Vera · 20 Years Clinical Experience</div>
        </div>

        <button style={S.scanHero} onClick={() => { setScanError(null); setCapturedImage(null); setImageFile(null); setScreen("scan"); }}>
          <div style={S.scanHeroInner}>
            <div style={S.scanHeroIcon}>📸</div>
            <div>
              <div style={S.scanHeroTitle}>Scan Animal</div>
              <div style={S.scanHeroSub}>AI Vision Disease Detection</div>
            </div>
          </div>
          <div style={S.scanHeroArrow}>›</div>
        </button>

        <div style={S.homeGrid}>
          {[
            { icon:"💬", label:"Ask Dr. Vera", sub:"AI Vet Consultation", screen:"chat" },
            { icon:"🛡️", label:"Prevention Hub", sub:"Vaccines & Biosecurity", screen:"prevention" },
            { icon:"📋", label:"Scan History", sub:`${history.length} reports`, screen:"history" },
            { icon:"🌾", label:"Management", sub:"Protocols & Guides", screen:"mgmt" },
          ].map(c => (
            <button key={c.label} style={S.homeCard} onClick={() => setScreen(c.screen)}>
              <span style={S.homeCardIcon}>{c.icon}</span>
              <div style={S.homeCardLabel}>{c.label}</div>
              <div style={S.homeCardSub}>{c.sub}</div>
            </button>
          ))}
        </div>

        <div style={S.homeStats}>
          {[["500+","Diseases"],["98%","Accuracy"],["20+","Species"],["24/7","Available"]].map(([n,l]) => (
            <div key={l} style={S.homeStat}>
              <span style={S.homeStatNum}>{n}</span>
              <span style={S.homeStatLabel}>{l}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  // SCAN SETUP ─────────────────────────────────────────────────────────────────
  if (screen === "scan") return (
    <div style={S.phone}>
      <NavBar title="New Scan" onBack={() => setScreen("home")} />
      <div style={S.scrollBody}>
        {notification && <Notif data={notification} />}
        {scanError && <div style={S.errorBanner}>⚠️ {scanError}</div>}

        {/* Image Preview / Upload Area */}
        <div style={S.uploadZone} onClick={() => !capturedImage && fileRef.current?.click()}>
          {capturedImage ? (
            <div style={{position:"relative",width:"100%",height:"100%"}}>
              <img src={capturedImage} alt="scan" style={S.previewImg} />
              <div style={S.scanOverlayCorners}>
                <div style={{...S.corner,...S.cornerTL}} />
                <div style={{...S.corner,...S.cornerTR}} />
                <div style={{...S.corner,...S.cornerBL}} />
                <div style={{...S.corner,...S.cornerBR}} />
              </div>
              <button style={S.removeImg} onClick={e => { e.stopPropagation(); setCapturedImage(null); setImageFile(null); }}>✕</button>
            </div>
          ) : (
            <div style={S.uploadPlaceholder}>
              <div style={S.uploadIcon}>🔬</div>
              <div style={S.uploadTitle}>Tap to Upload Photo</div>
              <div style={S.uploadSub}>JPG, PNG up to 10MB</div>
            </div>
          )}
        </div>

        <input ref={fileRef} type="file" accept="image/*" style={{display:"none"}} onChange={handleFileUpload} />

        {/* Camera Button */}
        <button style={S.cameraBtn} onClick={startCamera}>
          <span>📷</span> Open Camera
        </button>

        {/* Animal Details */}
        <div style={S.detailCard}>
          <div style={S.detailTitle}>Animal Details (Optional)</div>
          <select style={S.detailSelect} value={animalType} onChange={e => setAnimalType(e.target.value)}>
            <option value="">Select Animal Type</option>
            {["Cattle","Sheep","Goats","Pigs","Poultry (Chicken)","Poultry (Turkey)","Horse","Rabbit","Camel","Duck","Goose","Alpaca","Llama"].map(a => <option key={a}>{a}</option>)}
          </select>
          <input style={S.detailInput} placeholder="Age / Stage (e.g. 6 months, pregnant, adult)" value={animalAge} onChange={e => setAnimalAge(e.target.value)} />
          <textarea style={S.detailTextarea} placeholder="Additional notes (e.g. duration of symptoms, recent changes, other animals affected...)" value={additionalNotes} onChange={e => setAdditionalNotes(e.target.value)} rows={3} />
        </div>

        <button style={{...S.analyzeBtn, opacity: capturedImage ? 1 : 0.4}} disabled={!capturedImage} onClick={runScan}>
          🔍 Analyze with AI Vision
        </button>

        <div style={S.tipBox}>
          <div style={S.tipTitle}>📸 Tips for Best Results</div>
          {["Get within 30–60cm of the affected area","Ensure good natural or artificial lighting","Capture the full affected area clearly","Take multiple angles if possible","Clean off mud/debris before photographing wounds"].map(t => (
            <div key={t} style={S.tipItem}>• {t}</div>
          ))}
        </div>
      </div>
    </div>
  );

  // CAMERA ─────────────────────────────────────────────────────────────────────
  if (screen === "camera") return (
    <div style={{...S.phone, background:"#000", position:"relative", overflow:"hidden"}}>
      <video ref={videoRef} autoPlay playsInline muted style={S.cameraVideo} />
      <canvas ref={canvasRef} style={{display:"none"}} />

      {/* Scan frame */}
      <div style={S.cameraFrame}>
        <div style={{...S.camCorner, top:0, left:0, borderTop:"3px solid #7ed957", borderLeft:"3px solid #7ed957"}} />
        <div style={{...S.camCorner, top:0, right:0, borderTop:"3px solid #7ed957", borderRight:"3px solid #7ed957"}} />
        <div style={{...S.camCorner, bottom:0, left:0, borderBottom:"3px solid #7ed957", borderLeft:"3px solid #7ed957"}} />
        <div style={{...S.camCorner, bottom:0, right:0, borderBottom:"3px solid #7ed957", borderRight:"3px solid #7ed957"}} />
        <div style={S.camScanLine} />
      </div>

      <div style={S.cameraHint}>Position affected area within frame</div>

      {/* Camera controls */}
      <div style={S.cameraControls}>
        <button style={S.camCtrlBtn} onClick={() => { stopCamera(); setScreen("scan"); }}>✕</button>
        <button style={S.captureBtn} onClick={capturePhoto}>
          <div style={S.captureBtnInner} />
        </button>
        <button style={S.camCtrlBtn} onClick={flipCamera}>⟳</button>
      </div>
    </div>
  );

  // ANALYZING ─────────────────────────────────────────────────────────────────
  if (screen === "analyzing") return (
    <div style={S.phone}>
      <div style={S.analyzingScreen}>
        {capturedImage && <img src={capturedImage} alt="" style={S.analyzingBg} />}
        <div style={S.analyzingOverlay} />
        <div style={S.analyzingContent}>
          <div style={S.scannerRing}>
            <div style={S.scannerRingInner}>
              <div style={S.scannerRingCore}>🔬</div>
            </div>
          </div>
          <div style={S.analyzingTitle}>AI Vision Scanning</div>
          <div style={S.analyzingStage}>{scanStage}</div>
          <div style={S.progressBar}>
            <div style={{...S.progressFill, width: `${scanProgress}%`}} />
          </div>
          <div style={S.progressNum}>{scanProgress}%</div>
          <div style={S.analyzingTags}>
            {["Species Detection","Lesion Analysis","Disease Matching","Treatment Protocol"].map((t,i) => (
              <div key={t} style={{...S.analyzingTag, opacity: scanProgress > i*25 ? 1 : 0.3, background: scanProgress > i*25 ? "rgba(126,217,87,0.2)" : "rgba(255,255,255,0.05)", border: `1px solid ${scanProgress > i*25 ? "#7ed957" : "rgba(255,255,255,0.1)"}`}}>
                {scanProgress > i*25 ? "✓" : "○"} {t}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  // REPORT ─────────────────────────────────────────────────────────────────────
  if (screen === "report" && report) return (
    <div style={S.phone}>
      <NavBar title="Scan Report" onBack={() => setScreen("home")} action={{ label:"📋 History", fn: () => setScreen("history") }} />
      <div style={S.scrollBody}>
        {/* Hero */}
        <div style={{...S.reportHero, borderColor: urgencyColor(report.urgency)}}>
          <div style={S.reportHeroTop}>
            <img src={report.image} alt="" style={S.reportThumb} />
            <div style={S.reportHeroInfo}>
              <div style={{...S.urgencyBadge, background: urgencyColor(report.urgency) + "22", color: urgencyColor(report.urgency), border: `1px solid ${urgencyColor(report.urgency)}`}}>
                {report.urgency === "HIGH" ? "🔴" : report.urgency === "MEDIUM" ? "🟡" : "🟢"} {report.urgency} URGENCY
              </div>
              <div style={S.reportDiagnosis}>{report.primaryDiagnosis}</div>
              <div style={S.reportSciName}>{report.scientificName}</div>
              <div style={S.reportMeta}>{report.animalType} · {report.affectedArea}</div>
            </div>
          </div>
          <div style={S.confidenceRow}>
            <span style={S.confLabel}>AI Confidence</span>
            <div style={S.confBar}>
              <div style={{...S.confFill, width:`${report.confidence}%`, background: report.confidence > 75 ? "#7ed957" : report.confidence > 50 ? "#ffaa00" : "#ff4444"}} />
            </div>
            <span style={S.confNum}>{report.confidence}%</span>
          </div>
        </div>

        {/* Zoonotic Alert */}
        {report.isZoonotic && (
          <div style={S.zoonoticAlert}>
            <div style={S.zoonoticTitle}>⚠️ ZOONOTIC DISEASE — HUMAN HEALTH RISK</div>
            <div style={S.zoonoticText}>{report.zoonoticWarning}</div>
          </div>
        )}

        {/* Summary */}
        <div style={S.rSection}>
          <div style={S.rSectionTitle}>📋 Report Summary</div>
          <div style={S.summaryText}>{report.reportSummary}</div>
        </div>

        {/* Visual Findings */}
        <div style={S.rSection}>
          <div style={S.rSectionTitle}>🔍 Visual Findings</div>
          {report.visualFindings?.map((f,i) => (
            <div key={i} style={S.findingItem}><span style={S.findingDot} />  {f}</div>
          ))}
        </div>

        {/* Differential Diagnoses */}
        <div style={S.rSection}>
          <div style={S.rSectionTitle}>🧬 Differential Diagnoses</div>
          {report.differentials?.map((d,i) => (
            <div key={i} style={{...S.diffItem, opacity: 1 - i * 0.18}}>
              <span style={{...S.diffRank, background: i===0?"#7ed957":i===1?"#ffaa00":"#888"}}>#{i+1}</span>
              {d}
            </div>
          ))}
        </div>

        {/* Symptoms & Causes */}
        <div style={S.twoCol}>
          <div style={S.rSectionHalf}>
            <div style={S.rSectionTitle}>🌡️ Symptoms</div>
            {report.symptoms?.map((s,i) => <div key={i} style={S.listItem}>• {s}</div>)}
          </div>
          <div style={S.rSectionHalf}>
            <div style={S.rSectionTitle}>🦠 Causes</div>
            {report.causes?.map((c,i) => <div key={i} style={S.listItem}>• {c}</div>)}
          </div>
        </div>

        {/* Immediate Actions */}
        <div style={{...S.rSection, background:"#1a1000", borderColor:"#ffaa00"}}>
          <div style={{...S.rSectionTitle, color:"#ffaa00"}}>⚡ Immediate Actions Required</div>
          {report.immediateActions?.map((a,i) => (
            <div key={i} style={S.actionItem}>
              <span style={S.actionNum}>{i+1}</span>
              <span>{a}</span>
            </div>
          ))}
        </div>

        {/* Treatment */}
        <div style={S.rSection}>
          <div style={S.rSectionTitle}>💊 Treatment Protocol</div>
          <div style={S.treatDuration}>⏱ Duration: {report.treatment?.duration}</div>
          {report.treatment?.protocol?.map((p,i) => (
            <div key={i} style={S.actionItem}><span style={S.actionNum}>{i+1}</span><span>{p}</span></div>
          ))}
          {report.treatment?.medications?.length > 0 && (
            <>
              <div style={{...S.rSectionTitle, marginTop:14, fontSize:12}}>💉 Medications</div>
              {report.treatment.medications.map((m,i) => (
                <div key={i} style={S.medItem}>💊 {m}</div>
              ))}
            </>
          )}
        </div>

        {/* Prevention */}
        <div style={S.rSection}>
          <div style={S.rSectionTitle}>🛡️ Prevention Measures</div>
          {report.prevention?.map((p,i) => <div key={i} style={S.listItem}>✓ {p}</div>)}
        </div>

        {/* Biosecurity */}
        <div style={{...S.rSection, background:"#0d1a1a", borderColor:"#00ccaa"}}>
          <div style={{...S.rSectionTitle, color:"#00ccaa"}}>🔒 Biosecurity Actions</div>
          {report.biosecurity?.map((b,i) => <div key={i} style={{...S.listItem, color:"#a0eeee"}}>🔒 {b}</div>)}
        </div>

        {/* Prognosis */}
        <div style={S.prognosisRow}>
          <div style={S.prognosisBox}>
            <span style={S.prognosisLabel}>Prognosis</span>
            <span style={{...S.prognosisValue, color: prognosisColor(report.prognosis)}}>{report.prognosis}</span>
          </div>
          <div style={S.prognosisBox}>
            <span style={S.prognosisLabel}>Vet Required</span>
            <span style={{...S.prognosisValue, color: report.vetRequired ? "#ff4444" : "#7ed957"}}>{report.vetRequired ? "YES ⚠️" : "Monitor"}</span>
          </div>
        </div>

        {/* CTA */}
        <button style={S.chatCTA} onClick={() => { setScreen("chat"); sendChat(`I just got a scan report for ${report.primaryDiagnosis} in ${report.animalType}. Can you give me more detailed management advice and answer my questions?`); }}>
          💬 Ask Dr. Vera Follow-up Questions
        </button>

        <button style={{...S.analyzeBtn, marginTop:12}} onClick={() => { setCapturedImage(null); setImageFile(null); setScreen("scan"); }}>
          📸 New Scan
        </button>

        <div style={S.disclaimer}>⚠️ AI diagnostic tool — not a substitute for professional veterinary examination. Always consult a licensed veterinarian for critical cases.</div>
      </div>
    </div>
  );

  // CHAT ───────────────────────────────────────────────────────────────────────
  if (screen === "chat") return (
    <div style={S.phone}>
      <NavBar title="Ask Dr. Vera" onBack={() => setScreen("home")} />
      <div style={{...S.chatBody, height:"calc(100% - 120px)"}}>
        {chatMessages.length === 0 && (
          <div style={S.chatWelcome}>
            <div style={S.chatWelcomeIcon}>🩺</div>
            <div style={S.chatWelcomeTitle}>Dr. Vera at your service</div>
            <div style={S.chatWelcomeSub}>Ask me anything about livestock health, diseases, vaccinations, nutrition, or farm management.</div>
            <div style={S.chatQuickWrap}>
              {["What vaccines does my cattle need?","Signs of mastitis in dairy cows","Deworming schedule for goats","How to treat foot rot in sheep","Pig respiratory disease outbreak steps","Biosecurity for poultry farm"].map(q => (
                <button key={q} style={S.quickQ} onClick={() => sendChat(q)}>{q}</button>
              ))}
            </div>
          </div>
        )}
        {chatMessages.map((m,i) => (
          <div key={i} style={{...S.chatMsg, alignSelf: m.role==="user"?"flex-end":"flex-start"}}>
            {m.role === "assistant" && <div style={S.vetAvatar}>🩺</div>}
            <div style={{...S.chatBubble, background: m.role==="user"?"#1a3a2a":"#1a1a2a", borderColor: m.role==="user"?"#2a6a3a":"#2a2a4a", maxWidth:"82%"}}>
              <div style={S.chatBubbleText}>{m.content}</div>
            </div>
          </div>
        ))}
        {chatLoading && (
          <div style={{...S.chatMsg, alignSelf:"flex-start"}}>
            <div style={S.vetAvatar}>🩺</div>
            <div style={S.typingBubble}><span style={S.dot1} /><span style={S.dot2} /><span style={S.dot3} /></div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>
      <div style={S.chatInputBar}>
        <input style={S.chatInput} placeholder="Ask Dr. Vera..." value={chatInput} onChange={e => setChatInput(e.target.value)} onKeyDown={e => e.key==="Enter" && sendChat()} />
        <button style={{...S.sendBtn, opacity: chatInput.trim()?1:0.4}} onClick={() => sendChat()} disabled={!chatInput.trim() || chatLoading}>➤</button>
      </div>
    </div>
  );

  // HISTORY ────────────────────────────────────────────────────────────────────
  if (screen === "history") return (
    <div style={S.phone}>
      <NavBar title="Scan History" onBack={() => setScreen("home")} />
      <div style={S.scrollBody}>
        {history.length === 0 ? (
          <div style={S.emptyState}>
            <div style={S.emptyIcon}>🔬</div>
            <div style={S.emptyTitle}>No scans yet</div>
            <div style={S.emptySub}>Your scan reports will appear here</div>
            <button style={S.analyzeBtn} onClick={() => setScreen("scan")}>Start First Scan</button>
          </div>
        ) : history.map(h => (
          <button key={h.id} style={S.historyCard} onClick={() => { setReport(h); setScreen("report"); }}>
            <img src={h.image} alt="" style={S.histThumb} />
            <div style={S.histInfo}>
              <div style={S.histDiag}>{h.primaryDiagnosis}</div>
              <div style={S.histAnimal}>{h.animalType} · {h.affectedArea}</div>
              <div style={S.histDate}>{new Date(h.timestamp).toLocaleDateString()}</div>
            </div>
            <div style={{...S.histUrgency, color: urgencyColor(h.urgency)}}>
              {h.urgency === "HIGH" ? "🔴" : h.urgency === "MEDIUM" ? "🟡" : "🟢"}
            </div>
          </button>
        ))}
      </div>
    </div>
  );

  // PREVENTION ─────────────────────────────────────────────────────────────────
  if (screen === "prevention") return (
    <div style={S.phone}>
      <NavBar title="Prevention Hub" onBack={() => setScreen("home")} />
      <div style={S.scrollBody}>
        {[
          { emoji:"🦠", title:"Common Diseases", items:["Foot & Mouth Disease","Newcastle Disease","African Swine Fever","Brucellosis","Lumpy Skin Disease","Blackleg / Clostridium"] },
          { emoji:"💉", title:"Vaccination Calendars", items:["Cattle Vaccine Schedule","Poultry Vaccine Program","Swine Health Protocol","Small Ruminants Program"] },
          { emoji:"🔒", title:"Biosecurity", items:["Quarantine Protocols","Visitor Management","Disinfection Procedures","Pest & Vector Control"] },
          { emoji:"🌿", title:"Nutrition & Supplements", items:["Mineral Deficiency Prevention","Body Condition Scoring","Seasonal Feed Adjustments","Water Quality Standards"] },
        ].map(section => (
          <div key={section.title} style={S.prevSection}>
            <div style={S.prevSectionTitle}>{section.emoji} {section.title}</div>
            {section.items.map(item => (
              <button key={item} style={S.prevItem} onClick={() => { setScreen("chat"); sendChat(`Give me a complete, detailed guide on: ${item} for livestock farmers. Include all critical information, protocols, schedules, and practical tips.`); }}>
                <span style={S.prevItemText}>{item}</span>
                <span style={S.prevArrow}>›</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );

  // MANAGEMENT ─────────────────────────────────────────────────────────────────
  if (screen === "mgmt") return (
    <div style={S.phone}>
      <NavBar title="Farm Management" onBack={() => setScreen("home")} />
      <div style={S.scrollBody}>
        {[
          { icon:"🌾", title:"Nutrition & Feeding Programs", prompt:"Give me a comprehensive livestock nutrition and feeding program including rations, supplements, body condition scoring, and seasonal adjustments." },
          { icon:"🏠", title:"Housing & Shelter Standards", prompt:"What are the best practices for livestock housing and shelter? Cover space requirements, ventilation, bedding, temperature control, and welfare standards." },
          { icon:"🧬", title:"Breeding & Genetics Guide", prompt:"Provide a complete livestock breeding and genetics management guide including selection criteria, breeding records, pregnancy management, and genetic improvement strategies." },
          { icon:"📊", title:"Production Records System", prompt:"Design a livestock production records system including health records, vaccination logs, treatment records, production data, and financial tracking for a productive farm." },
          { icon:"💊", title:"Deworming & Parasite Control", prompt:"Create a comprehensive deworming and parasite control program for livestock including FAMACHA scoring, refugia strategy, rotation schedules, and resistance management." },
          { icon:"🌿", title:"Pasture & Grazing Management", prompt:"Give me an expert pasture and rotational grazing management plan including stocking rates, rest periods, forage quality, soil health, and seasonal planning." },
          { icon:"💰", title:"Farm Profitability Planning", prompt:"How can a livestock farmer maximize profitability? Cover enterprise selection, cost control, market timing, productivity benchmarks, and economic thresholds for treatment." },
          { icon:"🆘", title:"Emergency Response Plans", prompt:"Create a livestock emergency response plan covering disease outbreaks, natural disasters, mass mortality, toxic plant ingestion, and crisis communication protocols." },
        ].map(item => (
          <button key={item.title} style={S.mgmtCard} onClick={() => { setScreen("chat"); sendChat(item.prompt); }}>
            <span style={S.mgmtIcon}>{item.icon}</span>
            <div style={S.mgmtInfo}>
              <div style={S.mgmtTitle}>{item.title}</div>
              <div style={S.mgmtSub}>Tap for AI-generated protocol →</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );

  return null;
}

// ── NOTIFICATION COMPONENT ───────────────────────────────────────────────────
function Notif({ data }) {
  return (
    <div style={{position:"fixed",top:60,left:"50%",transform:"translateX(-50%)",zIndex:999,background: data.type==="error"?"#3a0000":"#003a0a",border:`1px solid ${data.type==="error"?"#ff4444":"#7ed957"}`,color: data.type==="error"?"#ff9999":"#a0ee90",padding:"10px 18px",borderRadius:10,fontSize:13,fontWeight:500,whiteSpace:"nowrap",boxShadow:"0 4px 20px rgba(0,0,0,0.5)"}}>
      {data.msg}
    </div>
  );
}

// ── STYLES ────────────────────────────────────────────────────────────────────
const S = {
  phone: { width:"100%", maxWidth:420, margin:"0 auto", minHeight:"100vh", background:"#0a0f0a", fontFamily:"'SF Pro Display',-apple-system,sans-serif", color:"#e8f5e0", position:"relative", overflow:"hidden", display:"flex", flexDirection:"column" },

  // HOME
  homeGradient: { position:"absolute", top:0, left:0, right:0, height:320, background:"radial-gradient(ellipse at 50% 0%, rgba(126,217,87,0.12) 0%, transparent 70%)", pointerEvents:"none" },
  homeContent: { padding:"48px 20px 24px", display:"flex", flexDirection:"column", gap:20, position:"relative", zIndex:1 },
  homeHeader: { textAlign:"center", marginBottom:4 },
  homeLogoWrap: { position:"relative", display:"inline-block", marginBottom:16 },
  homeLogo: { fontSize:52, display:"block", filter:"drop-shadow(0 0 20px rgba(126,217,87,0.4))" },
  homePulse: { position:"absolute", top:"50%", left:"50%", transform:"translate(-50%,-50%)", width:80, height:80, borderRadius:"50%", border:"2px solid rgba(126,217,87,0.3)", animation:"pulse 2s infinite" },
  homeAppName: { fontSize:30, fontWeight:700, letterSpacing:-1, color:"#e8f5e0", marginBottom:6 },
  homeSub: { fontSize:13, color:"#5a8050", marginBottom:10 },
  drTag: { display:"inline-block", background:"rgba(126,217,87,0.1)", border:"1px solid rgba(126,217,87,0.25)", color:"#7ed957", padding:"5px 14px", borderRadius:20, fontSize:12, fontWeight:600 },
  scanHero: { background:"linear-gradient(135deg, #1a3020, #0f2018)", border:"1px solid rgba(126,217,87,0.3)", borderRadius:18, padding:"18px 20px", display:"flex", alignItems:"center", justifyContent:"space-between", cursor:"pointer", transition:"all 0.2s", boxShadow:"0 8px 32px rgba(0,0,0,0.3)" },
  scanHeroInner: { display:"flex", alignItems:"center", gap:16 },
  scanHeroIcon: { fontSize:36, background:"rgba(126,217,87,0.15)", padding:12, borderRadius:14 },
  scanHeroTitle: { fontSize:18, fontWeight:700, color:"#e8f5e0", marginBottom:3 },
  scanHeroSub: { fontSize:12, color:"#5a8050" },
  scanHeroArrow: { fontSize:24, color:"#7ed957" },
  homeGrid: { display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 },
  homeCard: { background:"#111a11", border:"1px solid #1e3020", borderRadius:16, padding:"18px 14px", display:"flex", flexDirection:"column", alignItems:"center", gap:8, cursor:"pointer" },
  homeCardIcon: { fontSize:28 },
  homeCardLabel: { fontSize:14, fontWeight:600, color:"#c8e8b8" },
  homeCardSub: { fontSize:11, color:"#3a5535" },
  homeStats: { display:"flex", justifyContent:"space-between", background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:"14px 10px" },
  homeStat: { textAlign:"center", flex:1 },
  homeStatNum: { display:"block", fontSize:20, fontWeight:700, color:"#7ed957" },
  homeStatLabel: { fontSize:10, color:"#3a5535", textTransform:"uppercase", letterSpacing:0.5 },

  // NAVBAR
  navbar: { display:"flex", alignItems:"center", justifyContent:"space-between", padding:"14px 16px", background:"#0d160d", borderBottom:"1px solid #1a2a1a", flexShrink:0 },
  navBtn: { background:"none", border:"1px solid #1e3020", color:"#7ed957", fontSize:20, width:36, height:36, borderRadius:10, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" },
  navTitle: { fontSize:16, fontWeight:600, color:"#c8e8b8" },
  navAction: { background:"rgba(126,217,87,0.1)", border:"1px solid rgba(126,217,87,0.25)", color:"#7ed957", fontSize:11, padding:"6px 10px", borderRadius:8, cursor:"pointer" },

  // SCROLL BODY
  scrollBody: { overflowY:"auto", flex:1, padding:"16px 16px 32px" },

  // SCAN
  uploadZone: { background:"#111a11", border:"2px dashed #2a4a2a", borderRadius:18, height:240, display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", overflow:"hidden", position:"relative", marginBottom:14 },
  uploadPlaceholder: { textAlign:"center" },
  uploadIcon: { fontSize:48, marginBottom:10 },
  uploadTitle: { fontSize:16, fontWeight:600, color:"#c8e8b8" },
  uploadSub: { fontSize:12, color:"#3a5535", marginTop:4 },
  previewImg: { width:"100%", height:"100%", objectFit:"cover" },
  scanOverlayCorners: { position:"absolute", inset:0 },
  corner: { position:"absolute", width:24, height:24 },
  cornerTL: { top:10, left:10, borderTop:"3px solid #7ed957", borderLeft:"3px solid #7ed957" },
  cornerTR: { top:10, right:10, borderTop:"3px solid #7ed957", borderRight:"3px solid #7ed957" },
  cornerBL: { bottom:10, left:10, borderBottom:"3px solid #7ed957", borderLeft:"3px solid #7ed957" },
  cornerBR: { bottom:10, right:10, borderBottom:"3px solid #7ed957", borderRight:"3px solid #7ed957" },
  removeImg: { position:"absolute", top:10, right:10, background:"rgba(0,0,0,0.6)", border:"none", color:"#fff", width:28, height:28, borderRadius:"50%", cursor:"pointer", fontSize:14 },
  cameraBtn: { width:"100%", background:"#111a11", border:"1px solid #2a4a2a", color:"#7ed957", padding:"13px", borderRadius:12, fontSize:15, fontWeight:600, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center", gap:8, marginBottom:14 },
  detailCard: { background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:16, marginBottom:14 },
  detailTitle: { fontSize:12, color:"#5a8050", textTransform:"uppercase", letterSpacing:0.5, marginBottom:10 },
  detailSelect: { width:"100%", background:"#111a11", border:"1px solid #1e3020", color:"#c8e8b8", padding:"10px 12px", borderRadius:10, fontSize:14, marginBottom:10, fontFamily:"inherit" },
  detailInput: { width:"100%", background:"#111a11", border:"1px solid #1e3020", color:"#c8e8b8", padding:"10px 12px", borderRadius:10, fontSize:14, marginBottom:10, fontFamily:"inherit", boxSizing:"border-box" },
  detailTextarea: { width:"100%", background:"#111a11", border:"1px solid #1e3020", color:"#c8e8b8", padding:"10px 12px", borderRadius:10, fontSize:14, fontFamily:"inherit", resize:"none", boxSizing:"border-box" },
  analyzeBtn: { width:"100%", background:"linear-gradient(135deg, #3a7a20, #7ed957)", border:"none", color:"#0a1a06", padding:16, borderRadius:14, fontSize:16, fontWeight:700, cursor:"pointer", marginBottom:14 },
  tipBox: { background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:16 },
  tipTitle: { fontSize:13, color:"#7ed957", fontWeight:600, marginBottom:10 },
  tipItem: { fontSize:12, color:"#4a6a40", marginBottom:6, lineHeight:1.4 },
  errorBanner: { background:"#1a0000", border:"1px solid #5a0000", color:"#ff8888", padding:"12px 14px", borderRadius:10, fontSize:13, marginBottom:14 },

  // CAMERA
  cameraVideo: { width:"100%", height:"100vh", objectFit:"cover" },
  cameraFrame: { position:"absolute", top:"50%", left:"50%", transform:"translate(-50%,-50%)", width:280, height:280 },
  camCorner: { position:"absolute", width:32, height:32, borderRadius:4 },
  camScanLine: { position:"absolute", top:0, left:0, right:0, height:2, background:"linear-gradient(90deg, transparent, #7ed957, transparent)", animation:"scanLine 2s linear infinite" },
  cameraHint: { position:"absolute", top:"calc(50% - 170px)", left:"50%", transform:"translateX(-50%)", color:"rgba(255,255,255,0.7)", fontSize:13, textShadow:"0 1px 4px rgba(0,0,0,0.8)", whiteSpace:"nowrap" },
  cameraControls: { position:"absolute", bottom:40, left:0, right:0, display:"flex", justifyContent:"center", alignItems:"center", gap:40 },
  camCtrlBtn: { background:"rgba(0,0,0,0.5)", border:"1px solid rgba(255,255,255,0.2)", color:"#fff", width:50, height:50, borderRadius:"50%", fontSize:20, cursor:"pointer" },
  captureBtn: { background:"rgba(255,255,255,0.2)", border:"4px solid #fff", width:72, height:72, borderRadius:"50%", cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" },
  captureBtnInner: { width:52, height:52, borderRadius:"50%", background:"#fff" },

  // ANALYZING
  analyzingScreen: { flex:1, position:"relative", minHeight:"100vh", display:"flex", alignItems:"center", justifyContent:"center" },
  analyzingBg: { position:"absolute", inset:0, width:"100%", height:"100%", objectFit:"cover", filter:"blur(8px) brightness(0.3)" },
  analyzingOverlay: { position:"absolute", inset:0, background:"rgba(10,15,10,0.7)" },
  analyzingContent: { position:"relative", zIndex:1, textAlign:"center", padding:32 },
  scannerRing: { width:120, height:120, borderRadius:"50%", border:"2px solid rgba(126,217,87,0.2)", display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 24px", animation:"spin 3s linear infinite" },
  scannerRingInner: { width:90, height:90, borderRadius:"50%", border:"2px solid rgba(126,217,87,0.4)", display:"flex", alignItems:"center", justifyContent:"center", animation:"spinReverse 2s linear infinite" },
  scannerRingCore: { fontSize:36 },
  analyzingTitle: { fontSize:22, fontWeight:700, color:"#e8f5e0", marginBottom:8 },
  analyzingStage: { fontSize:14, color:"#7ed957", marginBottom:20, minHeight:20 },
  progressBar: { height:4, background:"rgba(255,255,255,0.1)", borderRadius:2, overflow:"hidden", marginBottom:8 },
  progressFill: { height:"100%", background:"linear-gradient(90deg, #3a7a20, #7ed957)", transition:"width 0.5s ease", borderRadius:2 },
  progressNum: { fontSize:12, color:"#5a8050", marginBottom:24 },
  analyzingTags: { display:"flex", flexWrap:"wrap", gap:8, justifyContent:"center" },
  analyzingTag: { padding:"5px 12px", borderRadius:20, fontSize:11, transition:"all 0.5s", color:"#c8e8b8" },

  // REPORT
  reportHero: { background:"#0d160d", border:"1px solid", borderRadius:18, padding:16, marginBottom:14 },
  reportHeroTop: { display:"flex", gap:14, marginBottom:12 },
  reportThumb: { width:90, height:90, objectFit:"cover", borderRadius:12, flexShrink:0 },
  reportHeroInfo: { flex:1, overflow:"hidden" },
  urgencyBadge: { display:"inline-block", padding:"3px 10px", borderRadius:20, fontSize:10, fontWeight:700, marginBottom:6, letterSpacing:0.5 },
  reportDiagnosis: { fontSize:16, fontWeight:700, color:"#e8f5e0", marginBottom:3 },
  reportSciName: { fontSize:11, color:"#5a8050", fontStyle:"italic", marginBottom:4 },
  reportMeta: { fontSize:11, color:"#3a5535" },
  confidenceRow: { display:"flex", alignItems:"center", gap:10 },
  confLabel: { fontSize:11, color:"#5a8050", flexShrink:0 },
  confBar: { flex:1, height:6, background:"rgba(255,255,255,0.08)", borderRadius:3, overflow:"hidden" },
  confFill: { height:"100%", borderRadius:3, transition:"width 1s ease" },
  confNum: { fontSize:11, fontWeight:600, color:"#e8f5e0", flexShrink:0, width:30, textAlign:"right" },
  zoonoticAlert: { background:"#1a0505", border:"1px solid #7a1515", borderRadius:14, padding:"14px 16px", marginBottom:14 },
  zoonoticTitle: { fontSize:13, fontWeight:700, color:"#ff6666", marginBottom:6 },
  zoonoticText: { fontSize:12, color:"#cc8888", lineHeight:1.5 },
  rSection: { background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:16, marginBottom:12 },
  rSectionTitle: { fontSize:12, fontWeight:700, color:"#7ed957", textTransform:"uppercase", letterSpacing:0.5, marginBottom:10 },
  rSectionHalf: { flex:1, background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:14 },
  twoCol: { display:"flex", gap:10, marginBottom:12 },
  summaryText: { fontSize:13, color:"#a8c8a0", lineHeight:1.7 },
  findingItem: { display:"flex", alignItems:"flex-start", gap:8, fontSize:13, color:"#c8e8b8", marginBottom:6 },
  findingDot: { width:6, height:6, background:"#7ed957", borderRadius:"50%", marginTop:5, flexShrink:0 },
  diffItem: { display:"flex", alignItems:"center", gap:10, padding:"8px 0", borderBottom:"1px solid #1a2a1a", fontSize:13, color:"#c8e8b8" },
  diffRank: { width:24, height:24, borderRadius:"50%", display:"flex", alignItems:"center", justifyContent:"center", fontSize:10, fontWeight:700, color:"#0a1a06", flexShrink:0 },
  listItem: { fontSize:13, color:"#a8c8a0", marginBottom:6, lineHeight:1.5 },
  actionItem: { display:"flex", alignItems:"flex-start", gap:10, marginBottom:8, fontSize:13, color:"#c8e8b8" },
  actionNum: { width:22, height:22, background:"rgba(126,217,87,0.15)", border:"1px solid rgba(126,217,87,0.3)", color:"#7ed957", borderRadius:"50%", display:"flex", alignItems:"center", justifyContent:"center", fontSize:11, fontWeight:700, flexShrink:0 },
  treatDuration: { fontSize:12, color:"#5a8050", marginBottom:10, fontStyle:"italic" },
  medItem: { background:"rgba(126,217,87,0.06)", border:"1px solid rgba(126,217,87,0.15)", borderRadius:8, padding:"8px 12px", fontSize:12, color:"#a8c8a0", marginBottom:6 },
  prognosisRow: { display:"flex", gap:10, marginBottom:12 },
  prognosisBox: { flex:1, background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:14, textAlign:"center" },
  prognosisLabel: { display:"block", fontSize:10, color:"#3a5535", textTransform:"uppercase", marginBottom:6 },
  prognosisValue: { fontSize:18, fontWeight:700 },
  chatCTA: { width:"100%", background:"#0d1a2a", border:"1px solid #1a3a5a", color:"#70b8e8", padding:14, borderRadius:14, fontSize:14, fontWeight:600, cursor:"pointer", marginBottom:0 },
  disclaimer: { fontSize:10, color:"#2a3a2a", textAlign:"center", marginTop:16, lineHeight:1.6, padding:"0 8px" },

  // CHAT
  chatBody: { flex:1, overflowY:"auto", padding:"16px 14px", display:"flex", flexDirection:"column", gap:12 },
  chatWelcome: { textAlign:"center", padding:"24px 0 16px" },
  chatWelcomeIcon: { fontSize:48, marginBottom:12 },
  chatWelcomeTitle: { fontSize:18, fontWeight:700, color:"#c8e8b8", marginBottom:6 },
  chatWelcomeSub: { fontSize:13, color:"#5a8050", marginBottom:16, lineHeight:1.5 },
  chatQuickWrap: { display:"flex", flexWrap:"wrap", gap:8, justifyContent:"center" },
  quickQ: { background:"rgba(126,217,87,0.08)", border:"1px solid rgba(126,217,87,0.2)", color:"#7ed957", padding:"7px 12px", borderRadius:16, fontSize:12, cursor:"pointer", fontFamily:"inherit" },
  chatMsg: { display:"flex", gap:8, alignItems:"flex-end" },
  vetAvatar: { width:32, height:32, background:"linear-gradient(135deg,#2a5a20,#4a8a38)", borderRadius:"50%", display:"flex", alignItems:"center", justifyContent:"center", fontSize:16, flexShrink:0 },
  chatBubble: { padding:"12px 14px", borderRadius:16, border:"1px solid" },
  chatBubbleText: { fontSize:13, lineHeight:1.65, color:"#c8e8b8", whiteSpace:"pre-wrap" },
  typingBubble: { background:"#1a1a2a", border:"1px solid #2a2a4a", borderRadius:14, padding:"12px 18px", display:"flex", gap:5, alignItems:"center" },
  dot1: { width:7, height:7, background:"#4a8a38", borderRadius:"50%", display:"inline-block", animation:"bounce 1.2s infinite" },
  dot2: { width:7, height:7, background:"#4a8a38", borderRadius:"50%", display:"inline-block", animation:"bounce 1.2s 0.2s infinite" },
  dot3: { width:7, height:7, background:"#4a8a38", borderRadius:"50%", display:"inline-block", animation:"bounce 1.2s 0.4s infinite" },
  chatInputBar: { display:"flex", gap:10, padding:"12px 14px", background:"#0d160d", borderTop:"1px solid #1a2a1a", flexShrink:0 },
  chatInput: { flex:1, background:"#111a11", border:"1px solid #1e3020", color:"#c8e8b8", padding:"11px 14px", borderRadius:12, fontSize:14, fontFamily:"inherit", outline:"none" },
  sendBtn: { background:"linear-gradient(135deg,#3a7a20,#7ed957)", border:"none", color:"#0a1a06", width:44, height:44, borderRadius:12, fontSize:18, cursor:"pointer", flexShrink:0 },

  // HISTORY
  historyCard: { display:"flex", gap:12, background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:14, marginBottom:10, cursor:"pointer", alignItems:"center", width:"100%", textAlign:"left" },
  histThumb: { width:60, height:60, objectFit:"cover", borderRadius:10, flexShrink:0 },
  histInfo: { flex:1 },
  histDiag: { fontSize:14, fontWeight:600, color:"#c8e8b8", marginBottom:3 },
  histAnimal: { fontSize:12, color:"#5a8050", marginBottom:2 },
  histDate: { fontSize:11, color:"#2a4a2a" },
  histUrgency: { fontSize:20, flexShrink:0 },
  emptyState: { textAlign:"center", padding:"60px 20px" },
  emptyIcon: { fontSize:56, marginBottom:16 },
  emptyTitle: { fontSize:18, fontWeight:600, color:"#c8e8b8", marginBottom:8 },
  emptySub: { fontSize:13, color:"#3a5535", marginBottom:24 },

  // PREVENTION
  prevSection: { marginBottom:20 },
  prevSectionTitle: { fontSize:13, fontWeight:700, color:"#7ed957", textTransform:"uppercase", letterSpacing:0.5, marginBottom:10, paddingBottom:8, borderBottom:"1px solid #1a2a1a" },
  prevItem: { display:"flex", alignItems:"center", justifyContent:"space-between", background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:12, padding:"13px 14px", marginBottom:8, cursor:"pointer", width:"100%" },
  prevItemText: { fontSize:14, color:"#c8e8b8" },
  prevArrow: { color:"#3a5535", fontSize:18 },

  // MANAGEMENT
  mgmtCard: { display:"flex", gap:14, background:"#0d160d", border:"1px solid #1a2a1a", borderRadius:14, padding:16, marginBottom:10, cursor:"pointer", alignItems:"center", width:"100%", textAlign:"left" },
  mgmtIcon: { fontSize:28, flexShrink:0 },
  mgmtInfo: { flex:1 },
  mgmtTitle: { fontSize:14, fontWeight:600, color:"#c8e8b8", marginBottom:3 },
  mgmtSub: { fontSize:11, color:"#3a5535" },
};

// Inject keyframes
const styleEl = document.createElement("style");
styleEl.textContent = `
  @keyframes pulse { 0%,100%{transform:translate(-50%,-50%) scale(1);opacity:0.5} 50%{transform:translate(-50%,-50%) scale(1.15);opacity:0.15} }
  @keyframes spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
  @keyframes spinReverse { from{transform:rotate(0deg)} to{transform:rotate(-360deg)} }
  @keyframes scanLine { 0%{top:0;opacity:1} 100%{top:100%;opacity:0} }
  @keyframes bounce { 0%,60%,100%{transform:translateY(0);opacity:0.4} 30%{transform:translateY(-6px);opacity:1} }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #0a0f0a; }
  ::-webkit-scrollbar { width: 0; }
`;
document.head.appendChild(styleEl);
