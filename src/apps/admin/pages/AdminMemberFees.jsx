import { useEffect, useMemo, useState } from "react";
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

function PaymentBadge({ payment, monthLabel }) {
    let tone = "attention";
    let path = "M12 7v6m0 4v.1";
    if (!payment) {
        tone = "muted";
        path = "M8 12h8";
    } else if (payment.hasFailed && payment.collectedAmount === 0) {
        tone = "failed";
    } else if (payment.collectedAmount === MEMBER_FEE_AMOUNT && !payment.hasFailed) {
        tone = "paid";
        path = "m7 12 3 3 7-7";
    }

    return (
        <span className="member-fees-payment" data-tone={tone} data-month={monthLabel}>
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

    const collectedAmount = rows.reduce((total, payment) => {
        if (["PAID", "PARTIAL", "PARTIALLY_REFUNDED"].includes(payment.status)) {
            return total + Number(payment.amount || 0);
        }
        return total;
    }, 0);
    const hasFailed = rows.some((payment) => payment.status === "FAILED");
    const allRefunded = rows.every((payment) => payment.status === "REFUNDED");
    const hasRefund = rows.some((payment) => ["REFUNDED", "PARTIALLY_REFUNDED"].includes(payment.status));
    const count = rows.length;

    let label;
    if (collectedAmount > MEMBER_FEE_AMOUNT) {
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
        collectedAmount,
        count,
        hasFailed,
        isPaid: collectedAmount >= MEMBER_FEE_AMOUNT,
        label,
    };
}

async function fetchAllPayments() {
    const rows = [];
    let from = 0;

    while (true) {
        const { data, error } = await supabase
            .from("member_fee_payments")
            .select("*")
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
    const monthLabel = isCurrentMonth ? "今月" : `${Number(selectedMonth.slice(5, 7))}月`;

    useEffect(() => {
        let alive = true;

        const load = async () => {
            setLoading(true);
            setError("");

            const [billingResult, paymentsResult, webhookResult] = await Promise.all([
                supabase
                    .from("member_billing")
                    .select("*, member:members(id,name,deleted_at)")
                    .order("member_id", { ascending: true }),
                fetchAllPayments(),
                supabase
                    .from("square_webhook_events")
                    .select("event_id,event_type,status,detail,received_at")
                    .in("status", ["unmatched", "error"])
                    .order("received_at", { ascending: false })
                    .limit(WEBHOOK_ISSUE_LIMIT),
            ]);

            if (!alive) return;
            const firstError = billingResult.error || paymentsResult.error || webhookResult.error;
            if (firstError) {
                setError(firstError.message);
                setLoading(false);
                return;
            }

            setBillingRows((billingResult.data ?? []).filter((row) => (
                row.member && (!row.member.deleted_at || hasOutstandingBilling(row))
            )));
            setPayments(paymentsResult.data ?? []);
            setWebhookIssues(webhookResult.data ?? []);
            setLoading(false);
        };

        load();
        return () => {
            alive = false;
        };
    }, []);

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

    const summary = useMemo(() => {
        const active = billingRows.filter((row) => row.subscription_status === "ACTIVE").length;
        const paid = billingRows.filter((row) => paymentSummaryByMemberAndMonth.get(`${row.member_id}:${selectedMonth}`)?.isPaid).length;
        const failed = billingRows.filter((row) => paymentSummaryByMemberAndMonth.get(`${row.member_id}:${selectedMonth}`)?.hasFailed).length;
        const waiting = billingRows.filter((row) => !isRegistered(row)).length;
        return { active, paid, failed, waiting };
    }, [billingRows, selectedMonth, paymentSummaryByMemberAndMonth]);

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

    if (loading) return <div className="admin-view">Loading...</div>;

    return (
        <div className="admin-view member-fees-admin">
            <div className="member-fees-heading">
                <h1 className="admin-view__title">Manage Member Fees</h1>
                <div className="member-fees-month" role="group" aria-label="入金対象月">
                    <button type="button" aria-label="前月" disabled={selectedMonth === "0001-01-01"}
                        onClick={() => setSelectedMonth(shiftMonth(selectedMonth, -1))}>‹</button>
                    <input type="month" aria-label="対象年月" min="0001-01" max={currentMonth.slice(0, 7)}
                        value={selectedMonth.slice(0, 7)}
                        onChange={({ target }) => {
                            const month = `${target.value}-01`;
                            if (/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(target.value) && month >= "0001-01-01" && month <= currentMonth) {
                                setSelectedMonth(month);
                            }
                        }} />
                    <button type="button" aria-label="翌月" disabled={isCurrentMonth}
                        onClick={() => setSelectedMonth(shiftMonth(selectedMonth, 1))}>›</button>
                    <button type="button" disabled={isCurrentMonth} onClick={() => setSelectedMonth(currentMonth)}>今月</button>
                </div>
            </div>
            <p className="admin-view__hint" aria-live="polite">
                {selectedMonth.slice(0, 4)}年{Number(selectedMonth.slice(5, 7))}月分の入金状況です。契約・登録は現在の状態、最終入金は全期間の記録です。
            </p>

            {error && (
                <div className="member-fees-alert" role="alert">
                    Error: {error}
                </div>
            )}

            <div className="member-fees-summary" aria-label="団員費サマリー">
                <div>有効な定期決済<strong>{summary.active}<small>人</small></strong></div>
                <div>登録待ち<strong data-tone="attention">{summary.waiting}<small>人</small></strong></div>
                <div>{monthLabel}入金済<strong data-tone="paid">{summary.paid}<small>人</small></strong></div>
                <div>{monthLabel}決済失敗<strong data-tone="failed">{summary.failed}<small>人</small></strong></div>
            </div>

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
                <h2>団員別の入金状況<small>{billingRows.length}人</small></h2>
                <table className="member-fees-table">
                    <thead>
                        <tr>
                            <th>団員</th>
                            <th>定期決済の契約</th>
                            <th>{monthLabel}の入金</th>
                            <th>最終入金</th>
                            <th>決済メール</th>
                            <th>登録</th>
                        </tr>
                    </thead>
                    <tbody>
                        {billingRows.map((row) => {
                            const paymentSummary = paymentSummaryByMemberAndMonth.get(`${row.member_id}:${selectedMonth}`);
                            const lastPayment = lastPaymentByMember.get(row.member_id);
                            const subscriptionLabel = SUBSCRIPTION_STATUS_LABELS[row.subscription_status] ?? row.subscription_status;
                            const registered = isRegistered(row);
                            const deactivated = row.subscription_status === "DEACTIVATED";
                            const memberName = row.member.deleted_at
                                ? `${row.member.name}（退団済み）`
                                : row.member.name;

                            return (
                                <tr key={row.id}>
                                    <td className="member-fees-table__member">{memberName}</td>
                                    <td data-label="定期決済の契約">
                                        <span className="member-fees-contract" data-status={row.subscription_status}>{subscriptionLabel}</span>
                                    </td>
                                    <td><PaymentBadge payment={paymentSummary} monthLabel={monthLabel} /></td>
                                    <td data-label="最終入金">{formatDate(lastPayment?.paid_at)}</td>
                                    <td data-label="決済メール">{row.billing_email || "—"}</td>
                                    <td data-label="登録">
                                        <button
                                            className="admin-view__button"
                                            type="button"
                                            onClick={() => copyRegistrationLink(row)}
                                            disabled={registered}
                                            title={deactivated
                                                ? "Square側で既存Subscriptionを再開してください"
                                                : registered ? "すでにSquareへ登録済みです" : "団員専用の登録URLをコピー"}
                                        >
                                            {deactivated
                                                ? "要再開"
                                                : registered
                                                    ? "登録済み"
                                                    : copiedMemberId === row.member_id ? "コピー済み" : "登録リンクをコピー"}
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
