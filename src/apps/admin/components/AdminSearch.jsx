import PagedRecords from "./PagedRecords";
import { useMemo, useState } from "react";


export default function AdminSearch({ ctx, credits, children }) {
    const members = ctx?.lists?.members?.data ?? [];
    const loading = !!ctx?.lists?.members?.loading;

    const [q, setQ] = useState("");
    const [memberId, setMemberId] = useState("");

    const filtered = useMemo(() => {
        const qq = q.trim().toLowerCase();
        return (credits ?? [])
            .filter((c) => !qq || `${c.credit_title ?? ""} ${c.credit_role ?? ""}`.toLowerCase().includes(qq))
            .filter((c) => !memberId || String(c.member_id) === String(memberId));
    }, [credits, q, memberId]);

    return (
        <PagedRecords
            title="クレジット"
            rows={filtered}
            fields={[
                { label: "活動日", value: (row) => row.credit_date },
                { label: "タイトル", value: (row) => row.credit_title },
                { label: "団員名", value: (row) => row.member?.name },
            ]}
            controls={
                <>
                    <input
                        type="search"
                        aria-label="クレジットを検索"
                        value={q}
                        placeholder="タイトル / 役職・役名"
                        onChange={(e) => setQ(e.target.value)}
                    />
                    <select
                        aria-label="劇団員"
                        value={memberId}
                        disabled={loading}
                        onChange={(e) => setMemberId(e.target.value)}
                    >
                        <option value="">{loading ? "読み込み中..." : "全ての劇団員"}</option>
                        {members.map((m) => (
                            <option key={m.id} value={m.id}>
                                {m.name}
                            </option>
                        ))}
                    </select>
                </>
            }
        >
            {children}
        </PagedRecords>
    );
}
