// src/admin/pages/AdminCredits.jsx
import { Outlet } from "react-router-dom";
import { useAdminCtx } from "../hooks/useAdminCtx";
import { RecordLink } from "../components/RecordList";
import AdminSearch from "../components/AdminSearch";
// import CreditFilter from "../components/CreditFilter.jsx";

export default function AdminCredits() {
    const ctx = useAdminCtx();
    const { data: credits, loading: creditsLoading, error: creditsError } = ctx.lists.credits;

    if (creditsLoading) return <div className="admin-view">Loading...</div>;
    if (creditsError) return <div className="admin-view">Error: {creditsError}</div>;

    return (
        <>
            <AdminSearch
                ctx={ctx}
                credits={credits}>
                {(filtered) => filtered.map((c) => (
                    <RecordLink
                        key={c.id}
                        id={c.id} // to CreditEditModal.jsx
                    >
                        <span className="records__body">
                            <small>{[c.credit_date, c.credit_role].filter(Boolean).join("　")}</small>
                            <b>{c.credit_title}</b>&emsp;{c.member?.name}
                        </span>
                    </RecordLink>
                ))}
            </AdminSearch>

            {/* ここにモーダル（members/:id）が重なる */}
            <Outlet context={ctx} />
        </>
    );
}
