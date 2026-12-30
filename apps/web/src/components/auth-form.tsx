"use client";
import { useEffect, useId, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, GitBranch, LoaderCircle, WifiOff } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Brand } from "./brand";
import { Notice } from "./ui";
import { emailFieldError, FieldError, textFieldError } from "./field-validation";

export function AuthForm({ register = false, reset = false }: { register?: boolean; reset?: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<"initial" | "otp" | "done" | "existing">("initial");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const fieldId = useId();
  const emailFirst = register || reset;
  const requesting = emailFirst && step === "initial";
  const requiresOtp = step === "otp";

  const requestPath = register ? "/auth/register/request" : reset ? "/auth/forgot-password" : "/auth/login";
  const finishPath = register ? "/auth/register" : reset ? "/auth/reset-password" : "/auth/login";
  const sentMessage = "Đã gửi mã xác nhận đến email của bạn. Mã có hiệu lực trong 15 phút.";
  const cooldownMessage = "Đã có yêu cầu gửi mã gần đây. Kiểm tra hộp thư hoặc chờ để gửi lại.";

  useEffect(() => {
    if (!resendAt) return;
    const update = () => setRemaining(Math.max(0, Math.ceil((resendAt - Date.now()) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [resendAt]);

  function markRequested() {
    setRemaining(60);
    setResendAt(Date.now() + 60_000);
  }

  function captureError(failure: unknown) {
    if (register && failure instanceof ApiError && failure.status === 409 && failure.fieldErrors.email) {
      setOtp(""); setPassword(""); setConfirmation(""); setMessage(""); setError(""); setFieldErrors({});
      setStep("existing");
      return;
    }
    if (reset && failure instanceof ApiError && failure.status === 404 && failure.fieldErrors.email) {
      setStep("initial"); setOtp(""); setPassword(""); setConfirmation(""); setMessage("");
      setResendAt(0); setRemaining(0); setFieldErrors(failure.fieldErrors);
      return;
    }
    if (failure instanceof ApiError && Object.keys(failure.fieldErrors).length) setFieldErrors(failure.fieldErrors);
    else if (failure instanceof ApiError && failure.status === 400 && step === "otp") setFieldErrors({ otp: failure.message });
    else setError(errorMessage(failure));
  }

  async function requestCode() {
    const result = await api<{ verificationRequired?: boolean; delivery?: "sent" | "cooldown" }>(requestPath, {
      method: "POST",
      body: JSON.stringify(emailFirst ? { email: email.trim() } : { email: email.trim(), password }),
    });
    if (!emailFirst && !result.verificationRequired) {
      let destination='/';try{const saved=sessionStorage.getItem('converge-auth-return');sessionStorage.removeItem('converge-auth-return');if(saved&&/^\/documents\/[0-9a-f-]{36}(?:[?#]|$)/i.test(saved))destination=saved;}catch{}router.replace(destination); router.refresh();
      return;
    }
    setOtp("");
    setStep("otp");
    setMessage(result.delivery === "cooldown" ? cooldownMessage : sentMessage);
    markRequested();
  }

  async function resend() {
    if (busy || Date.now() < resendAt) return;
    setError("");
    setMessage("");
    setFieldErrors({});
    setBusy(true);
    try { await requestCode(); }
    catch (failure) { captureError(failure); }
    finally { setBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const errors = {
      email: requesting || !emailFirst ? emailFieldError(email) : "",
      otp: requiresOtp && !/^\d{6}$/.test(otp) ? "Nhập đúng 6 chữ số trong email." : "",
      name: register && requiresOtp ? textFieldError(name, { label: "Họ và tên", min: 2, max: 80 }) : "",
      password: requesting ? "" : textFieldError(password, { label: reset ? "Mật khẩu mới" : "Mật khẩu", min: 10, max: 128, trim: false }),
      confirmation: reset && requiresOtp
        ? textFieldError(confirmation, { label: "Xác nhận mật khẩu mới", trim: false }) ||
          (password !== confirmation ? "Hai mật khẩu phải giống nhau." : "")
        : "",
    };
    setFieldErrors(errors);
    const invalidField = (Object.keys(errors) as (keyof typeof errors)[]).find(key => errors[key]);
    if (invalidField) {
      (event.currentTarget.elements.namedItem(invalidField) as HTMLInputElement | null)?.focus();
      return;
    }
    setBusy(true);
    try {
      if (requesting) await requestCode();
      else {
        const result = await api<{ verificationRequired?: boolean; delivery?: "sent" | "cooldown" }>(finishPath, {
          method: "POST",
          body: JSON.stringify({ email: email.trim(), password, ...(register ? { name: name.trim() } : {}), ...(requiresOtp ? { otp } : {}) }),
        });
        if (reset) {
          setPassword(""); setConfirmation(""); setOtp(""); setMessage(""); setStep("done");
        } else if (result.verificationRequired) {
          setStep("otp");
          setMessage(result.delivery === "cooldown" ? cooldownMessage : sentMessage);
          markRequested();
        } else {
          let destination='/';try{const saved=sessionStorage.getItem('converge-auth-return');sessionStorage.removeItem('converge-auth-return');if(saved&&/^\/documents\/[0-9a-f-]{36}(?:[?#]|$)/i.test(saved))destination=saved;}catch{}router.replace(destination); router.refresh();
        }
      }
    } catch (failure) { captureError(failure); }
    finally { setBusy(false); }
  }

  function changeEmail() {
    setStep("initial"); setOtp(""); setPassword(""); setConfirmation(""); setName(""); 
    setResendAt(0); setRemaining(0);
    setFieldErrors({}); setError(""); setMessage("");
  }

  function change(field: string, setter: (value: string) => void, value: string) {
    setter(value);
    if (error) setError("");
    if (fieldErrors[field]) setFieldErrors(previous => ({ ...previous, [field]: "" }));
  }

  function field(name: string) {
    return { name, "aria-invalid": Boolean(fieldErrors[name]), "aria-describedby": fieldErrors[name] ? `${fieldId}-${name}` : undefined };
  }

  function errorFor(name: string) { return <FieldError id={`${fieldId}-${name}`} message={fieldErrors[name]} />; }

  const heading = reset ? "Đặt lại mật khẩu" : register ? "Đăng ký tài khoản" : "Đăng nhập";
  const description = reset ? "Nhận mã xác nhận qua email của tài khoản." : register
    ? "Xác minh email để tạo tài khoản Converge." : "Đăng nhập để tiếp tục viết cùng nhóm.";
  const passwordLabel = reset ? "Mật khẩu mới" : "Mật khẩu";
  const buttonText = requesting ? "Gửi mã xác nhận" : reset ? "Đặt lại mật khẩu" : register ? "Tạo tài khoản" : "Đăng nhập";

  return <main className="auth-page">
    <section className="auth-story">
      <Brand />
      <div className="auth-story-body">
        <span className="auth-section-label">KHÔNG GIAN LÀM VIỆC NHÓM</span>
        <h1>Soạn thảo và cộng tác tài liệu</h1>
        <p>Một không gian để nhóm cùng viết, tiếp tục làm việc khi mất kết nối và kiểm soát những thay đổi qua từng phiên bản.</p>
        <div className="auth-feature-list">
          <div><span><Check size={20} /></span><div><strong>Cộng tác thời gian thực</strong><p>Cùng chỉnh sửa và theo dõi thay đổi của thành viên.</p></div></div>
          <div><span><WifiOff size={20} /></span><div><strong>Làm việc ngoại tuyến</strong><p>Tiếp tục soạn thảo và đồng bộ khi kết nối trở lại.</p></div></div>
          <div><span><GitBranch size={20} /></span><div><strong>Nhánh và phiên bản</strong><p>Rà soát nội dung trước khi hợp nhất.</p></div></div>
        </div>
      </div>
      <div className="auth-story-footer">CONVERGE <span>Nền tảng cộng tác tài liệu</span></div>
    </section>
    <section className="auth-form-side">
      <div className="auth-form-container">
        {emailFirst && step !== "existing" && step !== "done" && <div className="auth-step" aria-label={requiresOtp ? "Bước 2 trên 2" : "Bước 1 trên 2"}><span className="active" /><span className={requiresOtp ? "active" : ""} /><small>{requiresOtp ? "Bước 2/2 · Xác nhận" : "Bước 1/2 · Email"}</small></div>}
        <h2>{step === "existing" ? "Email đã được đăng ký" : heading}</h2>
        {step === "existing" ? <>
          <Notice>Địa chỉ email này đã được đăng ký tài khoản Converge. Bạn không cần tạo tài khoản mới.</Notice>
          <p className="auth-existing-email">{email.trim()}</p>
          <Link className="button primary auth-submit" href="/login">Đăng nhập</Link>
          <p className="auth-switch"><Link href="/forgot-password">Quên mật khẩu?</Link></p>
          <button className="text-button" type="button" onClick={changeEmail}>Đăng ký bằng email khác</button>
        </> : step === "done" ? <>
          <Notice tone="success">Đã đặt lại mật khẩu. Hãy đăng nhập bằng mật khẩu mới.</Notice>
          <Link className="button primary" href="/login">Đăng nhập</Link>
        </> : <>
          <p>{description}</p>
          {message && <p className="auth-code-status" role="status">{message}</p>}
          {error && <Notice>{error}</Notice>}
          <form noValidate onSubmit={submit} className="auth-form">
            <label>Email
              <input {...field("email")} aria-label="Email" type="email" autoComplete="email" required
                readOnly={requiresOtp || busy} value={email} placeholder="ban@example.com"
                onChange={event => change("email", setEmail, event.target.value)} />
              {errorFor("email")}
            </label>
            {requiresOtp && <label>Mã xác nhận
              <input {...field("otp")} aria-label="Mã xác nhận" type="text" inputMode="numeric" autoComplete="one-time-code"
                readOnly={busy} value={otp} placeholder="Nhập 6 chữ số" maxLength={6} required onChange={event => change("otp", setOtp, event.target.value.replace(/\D/g, "").slice(0, 6))} />
              {errorFor("otp")}
            </label>}
            {register && requiresOtp && <label>Họ và tên
              <input {...field("name")} aria-label="Họ và tên" autoComplete="name" readOnly={busy} value={name} required
                onChange={event => change("name", setName, event.target.value)} />
              {errorFor("name")}
            </label>}
            {!requesting && <label>{passwordLabel}
              <input {...field("password")} aria-label={passwordLabel} type="password" readOnly={busy || (!emailFirst && requiresOtp)} value={password} required
                autoComplete={emailFirst ? "new-password" : "current-password"}
                onChange={event => change("password", setPassword, event.target.value)} />
              {errorFor("password")}
            </label>}
            {reset && requiresOtp && <label>Xác nhận mật khẩu mới
              <input {...field("confirmation")} aria-label="Xác nhận mật khẩu mới" type="password" autoComplete="new-password" readOnly={busy}
                value={confirmation} required onChange={event => change("confirmation", setConfirmation, event.target.value)} />
              {errorFor("confirmation")}
            </label>}
            <button className="button primary auth-submit" disabled={busy}>
              {busy && <LoaderCircle size={18} className="spin" />}{buttonText}{!busy && <ArrowRight size={18} />}
            </button>
            {requiresOtp && <div className="auth-code-actions">
              <button className="text-button" type="button" onClick={() => void resend()} disabled={busy || remaining > 0}>{remaining > 0 ? `Gửi lại mã (${remaining}s)` : "Gửi lại mã"}</button>
              <button className="text-button" type="button" onClick={changeEmail} disabled={busy}>Đổi email</button>
            </div>}
          </form>
          {requiresOtp && <p className="auth-otp-help">Chưa thấy mã? Kiểm tra thư rác hoặc mục Quảng cáo.</p>}
          {reset && requesting && <p className="auth-switch">Chưa có tài khoản? <Link href="/register">Đăng ký ngay</Link></p>}
          {!emailFirst && <p className="auth-switch"><Link href="/forgot-password">Quên mật khẩu?</Link></p>}
          <p className="auth-switch">
            {register ? "Đã có tài khoản? " : reset ? "" : "Chưa có tài khoản? "}
            <Link href={emailFirst ? "/login" : "/register"}>{emailFirst ? "Đăng nhập" : "Tạo tài khoản"}</Link>
          </p>
          <p className="auth-footnote">Tài liệu chỉ được chia sẻ với những người bạn cấp quyền.</p>
        </>}
      </div>
    </section>
  </main>;
}
