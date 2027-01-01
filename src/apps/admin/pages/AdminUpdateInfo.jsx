import { useState } from "react";
import { Outlet } from "react-router-dom";
import { useAdminCtx } from "../hooks/useAdminCtx";
import { RecordList, RecordLink } from "../components/RecordList";

export default function AdminUpdateInfo() {
    const [query, setQuery] = useState("");
    const ctx = useAdminCtx();
    const { data, error, loading } = ctx.lists.updates;

    if (loading) return <div className="admin-view">Loading...</div>;
    if (error) return <div className="admin-view">Error: {error}</div>;

    const search = query.trim().toLowerCase();
    const rows = data.filter((d) =>
        [d.update_date, d.update_title, d.categories].join(" ").toLowerCase().includes(search)
    );
    return (
        <>
            <RecordList
                title="更新情報"
                count={rows.length}
                controls={<input type="search" aria-label="更新情報を検索" placeholder="検索" value={query} onChange={(e) => setQuery(e.target.value)} />}
            >
                {rows.map((d) => {
                    const title = d.update_title || `update#${d.id}`;
                    const date = d.update_date || "no date";
                    const category = Array.isArray(d.categories) ? d.categories.join(", ") : d.categories;

                    return (
                        <RecordLink key={d.id} id={d.id}>
                            <span className="records__body">
                                <small>{date}&emsp;{category}</small>
                                <b>{title}</b>
                            </span>
                        </RecordLink>
                    );
                })}
            </RecordList>

            <Outlet context={ctx} />
        </>
    );
}
