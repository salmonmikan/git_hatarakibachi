import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import supabase from "@src/utils/supabase.ts";
import "./admin_view.scss";
import "./AdminMemberFees.scss";

const SUBSCRIPTION_STATUS_LABELS = {
    NOT_REGISTERED: "未登録",
    PENDING: "登録待ち",
    ACTIVE: "有効",
    PAUSED: "休止中",
    CANCELED: "解約済み",
    DEACTIVATED: "無効",
    COMPLETED: "完了",
};

const PAYMENT_STATUS_LABELS = {
    PAID: "入金済",
    PARTIAL: "一部入金",
    FAILED: "決済失敗",
    REFUNDED: "全額返金",
    PARTIALLY_REFUNDED: "一部返金",
};

const REREGISTERABLE_STATUSES = new Set(["CANCELED", "COMPLETED"]);
const METHODS = { paypay: "PayPay", bank: "銀行振込", cash: "現金" };
const MEMBER_FEE_AMOUNT = 1000;
const PAYMENT_PAGE_SIZE = 1000;
const WEBHOOK_ISSUE_LIMIT = 20;

function getCurrentMonth() {
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
    }).formatToParts(new Date());
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    return `${year}-${month}-01`;
}

function shiftMonth(month, step) {
    const date = new Date(month);
    date.setUTCMonth(date.getUTCMonth() + step);
    return date.toISOString().slice(0, 10);
}

function formatMonth(month) {
    return `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月`;
}

function isRetired(row) {
    return row.member.deleted_at || row.member.affiliation_code === "retired";
}

function memberName(row) {
    return isRetired(row) ? `${row.member.name}（退団済み）` : row.member.name;
}

function Contract({ row }) {
    return (
        <span className="member-fees-contract" data-status={row.subscription_status}>
            {SUBSCRIPTION_STATUS_LABELS[row.subscription_status] ?? row.subscription_status}
        </span>
    );
}

function PaymentBadge({ payment }) {
    let tone = "attention";
    let path = "M12 7v6m0 4v.1";
    if (payment?.conflict) {
        tone = "attention";
    } else if (!payment) {
        tone = "muted";
        path = "M8 12h8";
    } else if (payment.hasFailed && payment.collectedAmount === 0) {
        tone = "failed";
    } else if (payment.collectedAmount === MEMBER_FEE_AMOUNT && !payment.hasFailed) {
        tone = "paid";
        path = "m7 12 3 3 7-7";
    }

    return (
        <span className="member-fees-payment" data-tone={tone}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5" />
                <path d={path} />
            </svg>
            {payment?.label ?? "入金記録なし"}
        </span>
    );
}

function formatDate(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat("ja-JP", {
        timeZone: "Asia/Tokyo",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date(value));
}

function getPublicSiteOrigin() {
    const configured = import.meta.env.VITE_PUBLIC_SITE_URL?.trim();
    if (configured) return configured.replace(/\/$/, "");

    const url = new URL(window.location.origin);
    if (url.hostname.startsWith("admin.")) {
        url.hostname = url.hostname.slice("admin.".length);
    } else if (url.hostname.startsWith("admin-")) {
        url.hostname = url.hostname.slice("admin-".length);
    }
    return url.origin;
}

function isRegistered(row) {
    return Boolean(row.square_subscription_id) && !REREGISTERABLE_STATUSES.has(row.subscription_status);
}

function hasOutstandingBilling(row) {
    return row.subscription_status === "PENDING"
        || Boolean(row.square_payment_link_id)
        || isRegistered(row);
}

function summarizeMonthPayments(rows) {
    if (!rows?.length) return null;

    const receipt = rows.find((item) => item.method);
    const invoices = rows.filter((item) => !item.method);
    const squareAmount = invoices.reduce((total, payment) => {
        if (["PAID", "PARTIAL", "PARTIALLY_REFUNDED"].includes(payment.status)) {
            return total + Number(payment.amount || 0);
        }
        return total;
    }, 0);
    // Squareの遅延通知で入金が重なった場合は二重計上せず、手動記録は照合用に残す。
    const conflict = Boolean(receipt && squareAmount > 0);
    const collectedAmount = squareAmount || receipt?.amount || 0;
    const hasFailed = rows.some((payment) => payment.status === "FAILED");
    const allRefunded = rows.every((payment) => payment.status === "REFUNDED");
    const hasRefund = rows.some((payment) => ["REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status));
    const count = rows.length;

    let label;
    if (conflict) {
        label = `要確認：Squareと${METHODS[receipt.method]}`;
    } else if (receipt) {
        label = METHODS[receipt.method] + (hasFailed ? " / 決済失敗あり" : "・入金済");
    } else if (collectedAmount > MEMBER_FEE_AMOUNT) {
        label = `過入金 ${collectedAmount.toLocaleString("ja-JP")}円（請求${count}件）`;
    } else if (collectedAmount === MEMBER_FEE_AMOUNT) {
        if (hasFailed) {
            label = `入金済 / 別請求失敗あり（請求${count}件）`;
        } else if (count > 1) {
            label = `入金済（請求${count}件）`;
        } else {
            label = "入金済";
        }
    } else if (collectedAmount > 0) {
        if (hasFailed) {
            label = `一部入金 ${collectedAmount.toLocaleString("ja-JP")}円 / 決済失敗あり`;
        } else if (hasRefund) {
            label = `返金後 ${collectedAmount.toLocaleString("ja-JP")}円`;
        } else {
            label = `一部入金 ${collectedAmount.toLocaleString("ja-JP")}円`;
        }
    } else if (allRefunded) {
        label = count > 1 ? `全額返金（請求${count}件）` : "全額返金";
    } else if (hasFailed) {
        label = count > 1 ? `決済失敗（請求${count}件）` : "決済失敗";
    } else {
        const status = rows[0]?.status;
        label = PAYMENT_STATUS_LABELS[status] ?? status ?? "未入金";
    }

    return {
        receipt,
        conflict,
        collectedAmount,
        count,
        hasFailed,
        isPaid: collectedAmount >= MEMBER_FEE_AMOUNT,
        label,
    };
}

async function fetchAllPayments(manual = false) {
    const rows = [];
    let from = 0;

    while (true) {
        const source = manual
            ? supabase.from("member_fee_receipts").select("id,member_id,target_month,amount,paid_at,method").eq("voided", false)
            : supabase.from("member_fee_payments").select("id,member_id,target_month,amount,paid_at,status");
        const { data, error } = await source
            .order("target_month", { ascending: false })
            .order("paid_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, from + PAYMENT_PAGE_SIZE - 1);

        if (error) return { data: null, error };

        const page = data ?? [];
        rows.push(...page);
        if (page.length < PAYMENT_PAGE_SIZE) break;
        from += PAYMENT_PAGE_SIZE;
    }

    return { data: rows, error: null };
}

export default function AdminMemberFees() {
    const [billingRows, setBillingRows] = useState([]);
    const [payments, setPayments] = useState([]);
    const [webhookIssues, setWebhookIssues] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [copiedMemberId, setCopiedMemberId] = useState(null);
    const currentMonth = useMemo(() => getCurrentMonth(), []);
    const [selectedMonth, setSelectedMonth] = useState(currentMonth);
    const isCurrentMonth = selectedMonth === currentMonth;
    const [searchParams, setSearchParams] = useSearchParams();
    const [query, setQuery] = useState("");
    const [detail, setDetail] = useState(null);
    const drawer = useRef(null);
    const [scope, setScope] = useState("current");
    const [annual, setAnnual] = useState(false);
    const [detailMonth, setDetailMonth] = useState(currentMonth);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState("");
    const [revision, setRevision] = useState(0);
    const months = Array.from({ length: 12 }, (_, i) => shiftMonth(selectedMonth, -i))
        .filter((m) => m >= "0001-01-01");

    function setFilter(key) {
        const params = new URLSearchParams(searchParams);
        if (key) params.set("filter", key);
        else params.delete("filter");
        setSearchParams(params, { replace: true });
        setQuery("");
    }

    function changeMonth(month) {
        setSelectedMonth(month);
        setFilter("");
    }

    function openDetails(row, month = selectedMonth) {
        setDetailMonth(month);
        setSaveError("");
        setDetail(row);
        drawer.current.showModal();
        drawer.current.scrollTop = 0;
    }

    async function saveReceipt(method, receipt) {
        const action = receipt ? "の受取記録を取り消します" : "を受取済みにします";
        if (saving || !window.confirm(`${memberName(detail)}・${formatMonth(detailMonth)}分・${METHODS[method]} 1,000円${action}か？\nSquareの請求や返金は行いません。`)) return;
        setSaving(true);
        try {
            const table = supabase.from("member_fee_receipts");
            const request = receipt
                ? table.update({ voided: true }).eq("id", receipt.id).eq("voided", false)
                : table.insert({ member_id: detail.member_id, target_month: detailMonth, method });
            const { error } = await request.select("id").single();
            if (error) throw error;
            drawer.current.close();
            setRevision((value) => value + 1);
        } catch {
            setSaveError("保存結果を確認できません。画面を再読み込みして入金状況を確認してください。");
        } finally {
            setSaving(false);
        }
    }

    useEffect(() => {
        let alive = true;

        const load = async () => {
            setLoading(true);
            setError("");

            const [billingResult, paymentsResult, receiptsResult, webhookResult] = await Promise.all([
                supabase
                    .from("member_billing")
                    .select("*, member:members(id,name,deleted_at,affiliation_code)")
                    .order("member_id", { ascending: true }),
                fetchAllPayments(),
                fetchAllPayments(true),
                supabase
                    .from("square_webhook_events")
                    .select("event_id,event_type,status,detail,received_at")
                    .in("status", ["unmatched", "error"])
                    .order("received_at", { ascending: false })
                    .limit(WEBHOOK_ISSUE_LIMIT),
            ]);

            if (!alive) return;
            const firstError = billingResult.error || paymentsResult.error || receiptsResult.error || webhookResult.error;
            if (firstError) {
                setBillingRows([]);
                setError(firstError.message);
                setLoading(false);
                return;
            }

            const records = [...paymentsResult.data, ...receiptsResult.data];
            const withHistory = new Set(records.map((item) => item.member_id));
            setBillingRows((billingResult.data ?? []).filter((row) => (
                row.member && (!row.member.deleted_at || hasOutstandingBilling(row) || withHistory.has(row.member_id))
            )));
            setPayments(records);
            setWebhookIssues(webhookResult.data ?? []);
            setLoading(false);
        };

        load();
        return () => {
            alive = false;
        };
    }, [revision]);

    const paymentSummaryByMemberAndMonth = useMemo(() => {
        const groups = new Map();
        for (const payment of payments) {
            const key = `${payment.member_id}:${payment.target_month}`;
            const group = groups.get(key) ?? [];
            group.push(payment);
            groups.set(key, group);
        }

        const summaries = new Map();
        for (const [key, rows] of groups.entries()) {
            summaries.set(key, summarizeMonthPayments(rows));
        }
        return summaries;
    }, [payments]);

    const lastPaymentByMember = useMemo(() => {
        const map = new Map();
        for (const payment of payments) {
            if (!payment.paid_at) continue;

            const current = map.get(payment.member_id);
            if (!current || Date.parse(payment.paid_at) > Date.parse(current.paid_at)) {
                map.set(payment.member_id, payment);
            }
        }
        return map;
    }, [payments]);

    const entries = useMemo(() => billingRows.map((row) => ({
        row,
        payment: paymentSummaryByMemberAndMonth.get(`${row.member_id}:${selectedMonth}`),
    })), [billingRows, paymentSummaryByMemberAndMonth, selectedMonth]);

    const total = entries.reduce((sum, entry) => sum + (entry.payment?.collectedAmount ?? 0), 0);
    const conflicts = entries.filter(({ payment }) => payment?.conflict).length;
    const filters = [
        { key: "paid", label: "入金済", tone: "paid", rows: entries.filter(({ payment }) => payment?.isPaid) },
        { key: "failed", label: "決済失敗", tone: "failed", rows: entries.filter(({ payment }) => payment?.hasFailed) },
        { key: "pending", label: "登録待ち（現在）", tone: "attention", rows: entries.filter(({ row }) => row.subscription_status === "PENDING") },
    ];
    const filter = filters.find(({ key }) => key === searchParams.get("filter"));
    const searchText = query.replace(/\s/g, "");
    const visible = (filter?.rows ?? entries).filter(({ row }) =>
        (scope === "all" || Boolean(isRetired(row)) === (scope === "retired"))
        && memberName(row).replace(/\s/g, "").includes(searchText));
    const selected = detail && paymentSummaryByMemberAndMonth.get(`${detail.member_id}:${detailMonth}`);

    const history = useMemo(() => {
        if (!detail) return [];
        const months = new Set([detailMonth, selectedMonth, currentMonth, shiftMonth(currentMonth, -1), shiftMonth(currentMonth, -2)]);
        for (const payment of payments) {
            if (payment.member_id === detail.member_id && payment.target_month <= currentMonth) months.add(payment.target_month);
        }
        return [...months].sort().reverse();
    }, [currentMonth, selectedMonth, detailMonth, detail, payments]);

    const copyRegistrationLink = async (row) => {
        const link = `${getPublicSiteOrigin()}/member-fee/register#token=${row.registration_token}`;
        try {
            await navigator.clipboard.writeText(link);
            setCopiedMemberId(row.member_id);
            window.setTimeout(() => setCopiedMemberId(null), 2000);
        } catch {
            setError("登録リンクをクリップボードへコピーできませんでした。");
        }
    };

    if (error && !billingRows.length) return <div className="member-fees-alert" role="alert">団員費を取得できません。再読み込みしてください。</div>;
    if (loading) return <div className="admin-view">Loading...</div>;

    return (
        <div className="admin-view member-fees-admin">
            <div className="member-fees-heading">
                <h1 className="admin-view__title">団員費</h1>
                <div className="member-fees-month" role="group" aria-label="入金対象月">
                    <button type="button" aria-label="前月" disabled={selectedMonth === "0001-01-01"}
                        onClick={() => changeMonth(shiftMonth(selectedMonth, -1))}>‹</button>
                    <input type="month" aria-label="対象年月" min="0001-01" max={currentMonth.slice(0, 7)}
                        value={selectedMonth.slice(0, 7)}
                        onChange={({ target }) => {
                            const month = `${target.value}-01`;
                            if (/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(target.value) && month >= "0001-01-01" && month <= currentMonth) {
                                changeMonth(month);
                            }
                        }} />
                    <button type="button" aria-label="翌月" disabled={isCurrentMonth}
                        onClick={() => changeMonth(shiftMonth(selectedMonth, 1))}>›</button>
                    <button type="button" disabled={isCurrentMonth} onClick={() => changeMonth(currentMonth)}>今月</button>
                </div>
            </div>
            {error && (
                <div className="member-fees-alert" role="alert">
                    Error: {error}
                </div>
            )}

            <section className="member-fees-summary">
                <h2 aria-live="polite">{formatMonth(selectedMonth)}分の入金</h2>
                <div className="member-fees-stats">
                    <button type="button" onClick={() => setFilter("")} title="入金状態の絞り込みを解除">
                        入金合計<strong>¥{total.toLocaleString("ja-JP")}</strong>
                    </button>
                    {filters.map(({ key, label, tone, rows }) => (
                        <button type="button" key={key} aria-pressed={filter?.key === key}
                            onClick={() => setFilter(filter?.key === key ? "" : key)}>
                            {label}<strong data-tone={tone}>{rows.length} 人</strong>
                        </button>
                    ))}
                </div>
                <small>集計は退団者を含みます。人数を押すと一覧を絞り込めます。契約は現在、最終入金は全期間の情報です。</small>
            </section>

            {conflicts > 0 && (
                <div className="member-fees-alert" role="alert">
                    Squareと手動記録が重複しています（{conflicts}人）。合計はSquare分のみを含みます。「すべて」で確認してください。
                </div>
            )}

            {webhookIssues.length > 0 && (
                <details className="member-fees-issues">
                    <summary>
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 3 1.8 21h20.4L12 3ZM12 10v4m0 3v.1" />
                        </svg>
                        Square連携の要確認イベント {webhookIssues.length === WEBHOOK_ISSUE_LIMIT && "直近"}{webhookIssues.length}件
                        <small>詳細</small>
                    </summary>
                    <ul>
                        {webhookIssues.map((event) => (
                            <li key={event.event_id}>
                                <time>{formatDate(event.received_at)}</time>
                                <div>
                                    {event.status === "unmatched"
                                        ? "照合できませんでした。団員の登録情報とSquareの記録を確認してください。"
                                        : "連携に失敗しました。技術詳細を管理者に共有してください。"}
                                    <details>
                                        <summary>技術詳細</summary>
                                        <strong>{event.event_type}（{event.status}）</strong>
                                        <div>{event.detail || "詳細なし"}</div>
                                    </details>
                                </div>
                            </li>
                        ))}
                    </ul>
                </details>
            )}

            <div className="member-fees-table-wrap">
                <div className="member-fees-toolbar">
                    <h2 aria-live="polite">{filter?.label ?? "団員一覧"}<small>{visible.length}人</small></h2>
                    {(filter || query) && <button type="button" onClick={() => setFilter("")}>絞り込み解除</button>}
                    <select aria-label="所属" value={scope} onChange={(event) => setScope(event.target.value)}>
                        <option value="current">退団以外</option>
                        <option value="retired">退団のみ</option>
                        <option value="all">すべて</option>
                    </select>
                    <button type="button" aria-pressed={annual} onClick={() => setAnnual(!annual)}>
                        {annual ? "月別一覧に戻る" : "過去12か月"}
                    </button>
                    <input type="search" value={query} placeholder="団員名で検索" aria-label="団員名で検索"
                        onChange={(event) => setQuery(event.target.value)} />
                </div>
                {annual ? (
                    <div className="fee-matrix" role="region" aria-label="団員別の入金履歴" tabIndex={0}>
                        <table>
                            <caption>各月のセルから受取を記録できます。記号「—」は入金記録なしです。</caption>
                            <thead><tr><th scope="col">団員</th>{months.map((m) => (
                                <th key={m} scope="col">{m.slice(0, 7).replace("-", "/")}</th>
                            ))}</tr></thead>
                            <tbody>{visible.map(({ row }) => (
                                <tr key={row.id}>
                                    <th scope="row">{memberName(row)}</th>
                                    {months.map((m) => {
                                        const item = paymentSummaryByMemberAndMonth.get(`${row.member_id}:${m}`);
                                        const label = item?.conflict ? "要確認" : METHODS[item?.receipt?.method] ?? item?.label ?? "—";
                                        return <td key={m}>
                                            <button type="button" onClick={() => openDetails(row, m)}
                                                aria-label={`${memberName(row)} ${formatMonth(m)} ${item?.label ?? "記録なし"}`}
                                                data-tone={item?.conflict || item?.hasFailed ? "attention" : item?.isPaid ? "paid" : ""}>
                                                {label}
                                            </button>
                                        </td>;
                                    })}
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>
                ) : (
                <table className="member-fees-table">
                    <thead>
                        <tr>
                            <th>団員</th>
                            <th>{formatMonth(selectedMonth)}分</th>
                            <th>現在の契約</th>
                            <th>最終入金</th>
                            <th aria-label="操作" />
                        </tr>
                    </thead>
                    <tbody>
                        {visible.map(({ row, payment }) => {
                            const registered = isRegistered(row);
                            const deactivated = row.subscription_status === "DEACTIVATED";
                            return (
                                <tr key={row.id} onClick={() => openDetails(row)}>
                                    <td className="member-fees-table__member">{memberName(row)}</td>
                                    <td><PaymentBadge payment={payment} /></td>
                                    <td><Contract row={row} /></td>
                                    <td data-label="最終入金">{formatDate(lastPaymentByMember.get(row.member_id)?.paid_at)}</td>
                                    <td>
                                        <div className="member-fees-actions">
                                            {deactivated ? (
                                                <span title="Square側で既存Subscriptionを再開してください">要再開</span>
                                            ) : !registered && !row.member.deleted_at && (
                                                <button type="button" onClick={(event) => {
                                                    event.stopPropagation();
                                                    copyRegistrationLink(row);
                                                }}>
                                                    {copiedMemberId === row.member_id ? "コピー済み" : "登録リンクをコピー"}
                                                </button>
                                            )}
                                            <button type="button" aria-label={`${memberName(row)}の詳細`}>
                                                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                )}
                {!visible.length && <p>該当する団員はいません。</p>}
            </div>

            <dialog className="member-fees-drawer" ref={drawer} aria-labelledby="fee-detail-title"
                onCancel={(event) => { if (saving) event.preventDefault(); }}
                onClose={() => setDetail(null)}
                onClick={(event) => {
                    if (!saving && event.clientX < event.currentTarget.getBoundingClientRect().left) drawer.current.close();
                }}>
                <div className="member-fees-drawer__heading">
                    <h2 id="fee-detail-title">団員費の詳細</h2>
                    <button type="button" aria-label="閉じる" disabled={saving} onClick={() => drawer.current.close()}>
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                    </button>
                </div>
                {detail && (
                    <div className="member-fees-drawer__body">
                        <h3>{memberName(detail)}</h3>
                        <dl>
                            <div><dt>現在の契約</dt><dd><Contract row={detail} /></dd></div>
                            <div><dt>決済メール</dt><dd>{detail.billing_email || "—"}</dd></div>
                            <div><dt>最終入金</dt><dd>{formatDate(lastPaymentByMember.get(detail.member_id)?.paid_at)}</dd></div>
                        </dl>
                        <h4>{formatMonth(detailMonth)}分の受取</h4>
                        <PaymentBadge payment={selected} />
                        <div className="fee-receipt">
                            {selected?.receipt ? (
                                <button type="button" disabled={saving || !!saveError}
                                    onClick={() => saveReceipt(selected.receipt.method, selected.receipt)}>受取記録を取り消す</button>
                            ) : !detail.member.deleted_at && !selected?.collectedAmount && Object.entries(METHODS).map(([method, label]) => (
                                <button type="button" key={method} disabled={saving || !!saveError}
                                    onClick={() => saveReceipt(method)}>{label}</button>
                            ))}
                        </div>
                        {selected?.conflict && <p role="alert">Square入金と手動記録が重複しています。集計にはSquare分だけを含めています。</p>}
                        {saveError && <p role="alert">{saveError}</p>}
                        <small>手動記録は月額1,000円です。Squareの自動請求は停止しません。</small>
                        <h4>入金履歴</h4>
                        <dl>
                            {history.map((month) => (
                                <div key={month}>
                                    <dt>{formatMonth(month)}{month === selectedMonth && <small>表示月</small>}</dt>
                                    <dd><PaymentBadge payment={paymentSummaryByMemberAndMonth.get(`${detail.member_id}:${month}`)} /></dd>
                                </div>
                            ))}
                        </dl>
                    </div>
                )}
            </dialog>
        </div>
    );
}
