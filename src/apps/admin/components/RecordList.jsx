import { Link } from "react-router-dom";
import "./RecordList.scss";

export function RecordList({ title, count, actions, controls, children }) {
    return (
        <div className="admin-view records">
            <div className="records__top">
                <h1>{title}</h1>
                <div className="records__actions">{actions ?? <Link to="new">＋ 追加</Link>}</div>
            </div>
            <section className="records__panel">
                <div className="records__top">
                    <h2>{title}一覧&emsp;<span aria-live="polite">{count}件</span></h2>
                    <div className="records__controls">{controls}</div>
                </div>
                {children}
                {!count && <p role="status">該当する項目がありません。</p>}
            </section>
        </div>
    );
}

export function RecordLink({ id, children }) {
    return (
        <Link to={String(id)} className="records__row">
            {children}
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9 5l7 7-7 7" />
            </svg>
        </Link>
    );
}
