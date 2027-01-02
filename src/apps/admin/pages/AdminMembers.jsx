// src/admin/pages/AdminMembers.jsx
import { Link, Outlet } from "react-router-dom";
import { useEffect, useState, useCallback } from "react";
import { useAdminCtx } from "../hooks/useAdminCtx";
import { SortableList } from "../components/Parts/SortableList.jsx";
import { RecordList, RecordLink } from "../components/RecordList";
import supabase from '@src/utils/supabase.ts'

const GAP = 100;
const toNum = (x) => {
    if (x == null) return null;
    const n = Number(x);
    return Number.isFinite(n) ? n : null;
};
const calcDisplayOrder = (prevOrder, nextOrder) => {
    const prev = toNum(prevOrder);
    const next = toNum(nextOrder);
    if (prev != null && next != null) return (prev + next) / 2;
    if (prev != null && next == null) return prev + GAP;
    if (prev == null && next != null) return next - GAP;
    return 0;
};

export default function AdminMembers() {
    const ctx = useAdminCtx();
    const { data: members, loading: membersLoading, error: membersError } = ctx.lists.members;
    // const supabase = supabase; // ↁEctxにsupabase入れてなぁE��ら、supabaseの取り方に合わせて
    const refreshMembers = ctx.lists.members.refresh;

    const [ordering, setOrdering] = useState(false);
    const [saving, setSaving] = useState(false);
    const [orderError, setOrderError] = useState(false);
    const [scope, setScope] = useState("current");
    const [query, setQuery] = useState("");
    const [membersUI, setMembersUI] = useState([]);

    useEffect(() => {
        setMembersUI(members ?? []);
    }, [members]);

    const onReorder = useCallback(
        async ({ newIndex, nextItems }) => {
            setOrderError(false);
            setSaving(true);
            setMembersUI(nextItems);

            const moved = nextItems[newIndex];
            const prev = nextItems[newIndex - 1];
            const next = nextItems[newIndex + 1];
            const newOrder = calcDisplayOrder(prev?.display_order, next?.display_order);

            try {
                const res = await supabase
                    .from("members")
                    .update({ display_order: newOrder })
                    .eq("id", moved.id);
                if (res.error) {
                    setOrderError(true);
                    await refreshMembers();
                } else {
                    setMembersUI((arr) =>
                        arr.map((m) => (m.id === moved.id ? { ...m, display_order: newOrder } : m))
                    );
                }
            } catch {
                setOrderError(true);
                await refreshMembers();
            } finally {
                setSaving(false);
            }
        },
        [refreshMembers]
    );

    if (membersLoading) return <div className="admin-view">Loading...</div>;
    if (membersError) return <div className="admin-view">Error: {membersError}</div>;

    const search = query.replace(/\s/g, "").toLowerCase();
    const rows = ordering ? membersUI : membersUI.filter((m) =>
        (scope === "all" || (m.affiliation_code === "retired") === (scope === "retired")) &&
        [m.name, m.hurigana, m.affiliation_label, m.role].join("").replace(/\s/g, "").toLowerCase().includes(search)
    );
    const memberInfo = (m) => (
        <span className="records__body">
            <b>{m.name || `member#${m.id}`}</b>
            <span className="records__badge" data-public={Number(m.state_flag) === 1}>
                {Number(m.state_flag) === 1 ? "公開中" : "非公開"}
            </span>
            <small>{[m.affiliation_label, m.role].filter(Boolean).join("　")}</small>
        </span>
    );

    return (
        <>
            <RecordList
                title="劇団員"
                count={rows.length}
                actions={<>
                    <button type="button" disabled={saving} onClick={() => setOrdering(!ordering)}>
                        {ordering ? "完了" : "表示順を変更"}
                    </button>
                    {!ordering && <Link to="new">＋ 追加</Link>}
                </>}
                controls={ordering
                    ? <span role="status">{saving ? "保存中…" : "退団者を含む全員の表示順です。変更はその都度保存されます。"}</span>
                    : <>
                        <select aria-label="退団状態で絞り込み" value={scope} onChange={(e) => setScope(e.target.value)}>
                            <option value="current">退団以外</option>
                            <option value="retired">退団のみ</option>
                            <option value="all">すべて</option>
                        </select>
                        <input type="search" aria-label="劇団員を検索" placeholder="検索" value={query} onChange={(e) => setQuery(e.target.value)} />
                    </>}
            >
                {orderError && <p role="alert">表示順を保存できませんでした。再度お試しください。</p>}
                {ordering ? (
                    <SortableList
                        items={membersUI}
                        getId={(m) => m.id}
                        onReorder={onReorder}
                        disabled={saving}
                        renderItem={memberInfo}
                    />
                ) : rows.map((m) => (
                    <RecordLink key={m.id} id={m.id}>{memberInfo(m)}</RecordLink>
                ))}
            </RecordList>
            <Outlet context={ctx} />
        </>
    );
}
