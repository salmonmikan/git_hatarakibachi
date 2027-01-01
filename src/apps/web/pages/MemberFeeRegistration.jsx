import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { pageVariants, pageTransition } from "@src/assets/_pageVariants.js";
import "./MemberFeeRegistration.scss";

const REGISTRATION_STORAGE_KEY = "hatarakibachi.memberFeeRegistrationToken";
const REGISTRATION_PATH = "/member-fee/register";
const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function tokenFromHash() {
    const prefix = "#token=";
    const hash = window.location.hash || "";
    if (!hash.startsWith(prefix)) return "";
    const token = hash.slice(prefix.length).trim();
    return TOKEN_PATTERN.test(token) ? token : "";
}

function readRegistrationToken() {
    // 新しく開いたリンクを優先し、不正なリンクで前の団員に戻らないようにする。
    if (window.location.hash.startsWith("#token=")) return tokenFromHash();
    try {
        const stored = window.sessionStorage.getItem(REGISTRATION_STORAGE_KEY)?.trim() ?? "";
        return TOKEN_PATTERN.test(stored) ? stored : "";
    } catch {
        return "";
    }
}

function clearRegistrationToken() {
    try {
        window.sessionStorage.removeItem(REGISTRATION_STORAGE_KEY);
    } catch {
        // storageが利用できない場合は削除不要。
    }
}

function PageMotion({ children, onEntered }) {
    const reduce = useReducedMotion();
    return (
        <motion.section
            className="page member-fee-page"
            initial={reduce ? false : "initial"}
            animate="enter"
            exit="exit"
            variants={pageVariants}
            transition={reduce ? { duration: 0 } : pageTransition}
            onAnimationComplete={() => {
                if (typeof onEntered === "function") onEntered();
            }}
        >
            {children}
        </motion.section>
    );
}

export default function MemberFeeRegistration({ onEntered }) {
    const [link, setLink] = useState(() => ({ token: readRegistrationToken(), revision: 0 }));

    useLayoutEffect(() => {
        // 同じパスへの貼り直しはページを再読込しないため、同じリンクでも再照会する。
        const receiveLink = (event) => {
            if (window.location.pathname !== REGISTRATION_PATH || !window.location.hash.startsWith("#token=")) return;
            const token = tokenFromHash();
            clearRegistrationToken();
            if (token) {
                try {
                    window.sessionStorage.setItem(REGISTRATION_STORAGE_KEY, token);
                } catch {
                    // 保存できない場合も今回の画面内でのみ利用する。
                }
            }
            window.history.replaceState(window.history.state, "", REGISTRATION_PATH);
            // 初回はストレージが使えなくても初期値で照会済み。貼り直し時だけ再作成する。
            setLink((prev) => !event && prev.token === token ? prev : { token, revision: prev.revision + 1 });
        };
        window.addEventListener("hashchange", receiveLink);
        receiveLink();
        return () => window.removeEventListener("hashchange", receiveLink);
    }, []);

    return <RegistrationForm key={link.revision} token={link.token} onEntered={onEntered} />;
}

function RegistrationForm({ token, onEntered }) {
    const active = useRef(false);
    useLayoutEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    const [registration, setRegistration] = useState(null);
    const [email, setEmail] = useState("");
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        let alive = true;

        const load = async () => {
            setLoading(true);
            setError("");
            if (!token) {
                setError("登録トークンを確認できませんでした。劇団運営から届いた登録URLを開き直してください。");
                setLoading(false);
                return;
            }
            try {
                const response = await fetch("/api/member-fee/registration", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Accept: "application/json" },
                    body: JSON.stringify({ action: "lookup", token }),
                });
                const body = await response.json();
                if (!response.ok) throw new Error(body.error || "登録情報を確認できませんでした。");
                if (!alive || !active.current) return;
                if (body.registered) clearRegistrationToken();
                setRegistration(body);
            } catch (loadError) {
                if (alive) setError(loadError instanceof Error ? loadError.message : "登録情報を確認できませんでした。");
            } finally {
                if (alive) setLoading(false);
            }
        };

        load();
        return () => {
            alive = false;
        };
    }, [token]);

    const openSquare = async (payload) => {
        if (submitting) return;

        setSubmitting(true);
        setError("");
        try {
            const response = await fetch("/api/member-fee/registration", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/json" },
                body: JSON.stringify({ action: "start", ...payload }),
            });
            const body = await response.json();
            if (!active.current) return;
            if (!response.ok) throw new Error(body.error || "決済ページを作成できませんでした。");
            if (!body.url) throw new Error("決済ページのURLを取得できませんでした。");
            clearRegistrationToken();
            window.location.assign(body.url);
        } catch (submitError) {
            setError(submitError instanceof Error ? submitError.message : "決済ページを作成できませんでした。");
            setSubmitting(false);
        }
    };

    const onSubmit = async (event) => {
        event.preventDefault();
        await openSquare({ token, email });
    };

    const onContinue = async () => {
        await openSquare({ token });
    };

    return (
        <PageMotion onEntered={onEntered}>
            <section className="member-fee-card" aria-labelledby="member-fee-title">
                <p className="member-fee-card__eyebrow">Member Fee</p>
                <h2 id="member-fee-title">劇団はたらきばち 団員費</h2>

                {loading && <p>登録情報を確認しています。</p>}

                {!loading && registration && (
                    <>
                        <p className="member-fee-card__member">{registration.memberName} さん</p>
                        <dl className="member-fee-summary">
                            <div>
                                <dt>団員費</dt>
                                <dd>月額 1,000円</dd>
                            </div>
                            <div>
                                <dt>決済</dt>
                                <dd>Squareによる定期決済</dd>
                            </div>
                        </dl>

                        {registration.status === "DEACTIVATED" ? (
                            <p className="member-fee-notice">
                                Square側で定期決済が無効化されています。劇団運営へ再開をご相談ください。
                            </p>
                        ) : registration.registered ? (
                            <p className="member-fee-notice">この団員はすでに定期決済へ登録されています。</p>
                        ) : registration.pending ? (
                            <div className="member-fee-form">
                                <p className="member-fee-notice">
                                    登録手続きの途中です。発行済みのSquare決済ページから続きを行えます。
                                </p>
                                <button type="button" onClick={onContinue} disabled={submitting}>
                                    {submitting ? "決済ページを確認中..." : "Squareの登録を続ける"}
                                </button>
                            </div>
                        ) : (
                            <form className="member-fee-form" onSubmit={onSubmit}>
                                <label htmlFor="member-fee-email">決済に使用するメールアドレス</label>
                                <input
                                    id="member-fee-email"
                                    name="email"
                                    type="email"
                                    autoComplete="email"
                                    value={email}
                                    onChange={(event) => setEmail(event.target.value)}
                                    required
                                    disabled={submitting}
                                />
                                <p className="member-fee-form__hint">
                                    次の画面からSquareの決済ページへ移動します。カード情報は劇団サイトでは保持しません。
                                </p>
                                <button type="submit" disabled={submitting}>
                                    {submitting ? "決済ページを準備中..." : "Squareで定期決済を登録する"}
                                </button>
                            </form>
                        )}
                    </>
                )}

                {error && <p className="member-fee-error" role="alert">{error}</p>}
            </section>
        </PageMotion>
    );
}

export function MemberFeeComplete({ onEntered }) {
    return (
        <PageMotion onEntered={onEntered}>
            <section className="member-fee-card" aria-labelledby="member-fee-complete-title">
                <p className="member-fee-card__eyebrow">Member Fee</p>
                <h2 id="member-fee-complete-title">団員費の登録を受け付けました</h2>
                <p>
                    Squareでの手続き内容は劇団の管理画面へ自動で反映されます。決済に関する確認が必要な場合は劇団運営へご連絡ください。
                </p>
            </section>
        </PageMotion>
    );
}
