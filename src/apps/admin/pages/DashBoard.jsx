import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import supabase from "@src/utils/supabase.ts";
import { fetchRecentNews, fetchRecentPerformances } from "../components/DashBoardApi.js";
// import '@src/index.scss'
import { useAdminCtx } from "../hooks/useAdminCtx";
import { buildSanityStudioEditUrl, getAdminSanityDataset } from "../components/sanityStudioLink.js";

const STATUS_LABEL = {
    published: "公開中",
    private: "非公開",
};

export default function DashBoard() {
    const { lists } = useAdminCtx(); // 返ってきたオブジェクトの中から lists だけ抜き出して、同名の変数 lists に入れる
    const { data: members, loading: membersLoading } = lists.members;
    const { data: credits, loading: creditsLoading } = lists.credits;

    const [loading, setLoading] = useState(true);
    const [recent, setRecent] = useState([]);
    const [stageInfo, setStageInfo] = useState([]);
    const [error, setError] = useState(null);
    const [failedCount, setFailedCount] = useState(null);
    const today = new Date();
    const month = today.toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 7);
    const visibleMembers = members.filter((member) => Number(member.state_flag) === 1).length;
    const updates = [...lists.updates.data]
        .sort((a, b) => String(b.update_date).localeCompare(String(a.update_date)))
        .slice(0, 3);
    const studioDataset = getAdminSanityDataset();

    // infoのトグル用
    const [openId, setOpenId] = useState(null);
    const toggle = (id) => {
        setOpenId((prev) => (prev === id ? null : id));
    };

    useEffect(() => {
        let alive = true;
        async function loadFailures() {
            const result = await supabase
                .from("member_fee_payments")
                .select("member_id", { count: "exact", head: true })
                .eq("target_month", `${month}-01`)
                .eq("status", "FAILED");
            if (alive) setFailedCount(result.error ? null : result.count);
        }
        loadFailures().catch(() => { if (alive) setFailedCount(null); });
        return () => { alive = false; };
    }, [month]);

    useEffect(() => {
        let alive = true;
        Promise.allSettled([fetchRecentNews(), fetchRecentPerformances()]).then(([news, performances]) => {
            if (!alive) return;
            setRecent(news.value?.data ?? []);
            setStageInfo(performances.value?.data ?? []);
            if (!news.value?.ok || !performances.value?.ok) setError("公演・ニュースの一部を取得できませんでした。");
            setLoading(false);
        });
        return () => { alive = false; };
    }, []);

    function studioRow(item, type) {
        const news = type === "news";
        const date = news ? item.publishedAt : item.performanceDate;
        return (
            <a key={item.id} className="workspace-row" target="_blank" rel="noopener noreferrer"
                href={buildSanityStudioEditUrl(item.id, type, studioDataset)}>
                <div>
                    <time>{date?.slice(0, 10).replaceAll("-", ".")}&emsp;{news ? "ニュース" : "公演"}</time>
                    <strong>{item.title}</strong>
                </div>
                {news && item.status && <span className="workspace-tag" data-public={item.status === "published"}>
                    {STATUS_LABEL[item.status] ?? item.status}
                </span>}
            </a>
        );
    }

    return (
        <div className="workspace-dashboard">
            <div className="workspace-between">
                <h1 className="workspace-title">ダッシュボード</h1>
                <time>{today.toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "full" })}</time>
            </div>

            <div className="workspace-grid">
                <section>
                    <div className="workspace-between">
                        <h2>劇団運営</h2>
                        <Link to="members">劇団員一覧&emsp;→</Link>
                    </div>
                    <p>{membersLoading ? "読み込み中…" : lists.members.error ? "劇団員を取得できませんでした" : (
                        <>劇団員 {members.length}人&emsp;<small>公開中 {visibleMembers}人 ・ 非公開 {members.length - visibleMembers}人</small></>
                    )}</p>
                    <div className="workspace-row">
                        <div><strong>団員費</strong>
                            {failedCount > 0 && <Link className="workspace-tag failed" to="member-fees?filter=failed">今月の決済失敗 {failedCount}件</Link>}
                        </div>
                        <Link to="member-fees" aria-label="団員費一覧">一覧&emsp;→</Link>
                    </div>
                    <div className="workspace-row">
                        <div><strong>クレジット</strong>&emsp;{creditsLoading ? "…" : lists.credits.error ? "取得失敗" : `${credits.length}件`}</div>
                        <Link to="credits" aria-label="クレジット一覧">一覧&emsp;→</Link>
                    </div>
                </section>
                <section>
                    <div className="workspace-between">
                        <h2>公演・ニュース</h2>
                        <a href={`https://hatarakibachi.sanity.studio/${studioDataset}`} target="_blank" rel="noopener noreferrer">Studio ↗</a>
                    </div>
                    {loading && <p>読み込み中…</p>}
                    {error && <p role="alert">{error}</p>}
                    {!loading && !error && !stageInfo.length && !recent.length && <p>公演・ニュースはありません。</p>}
                    {stageInfo[0] && studioRow(stageInfo[0], "performance")}
                    {recent[0] && studioRow(recent[0], "news")}
                    {(stageInfo.length > 1 || recent.length > 1) && (
                        <details>
                            <summary>さらに表示</summary>
                            {stageInfo.slice(1).map((item) => studioRow(item, "performance"))}
                            {recent.slice(1).map((item) => studioRow(item, "news"))}
                        </details>
                    )}
                </section>
            </div>

            <section>
                <div className="workspace-between">
                    <h2>最近の更新情報</h2>
                    <Link to="update-info">すべて見る&emsp;→</Link>
                </div>
                {lists.updates.loading ? <p>読み込み中…</p> : lists.updates.error ? <p role="alert">更新情報を取得できませんでした。</p> :
                    !updates.length ? <p>更新情報はありません。</p> : (
                    <ul className="workspace-update">
                        {updates.map((m) => {
                            const hasDesc = !!m.update_description?.trim();
                            const isOpen = openId === m.id;

                            return (
                                <li key={m.id} className={`workspace-update__item ${isOpen ? "is-open" : ""}`}>
                                    <div className="workspace-update__meta">
                                        <span className="workspace-update__date">{m.update_date}</span>
                                        <span className="workspace-update__category">
                                            {(m.categories ?? []).join(" / ")}
                                        </span>
                                    </div>

                                    {/* タイトル：詳細がある時だけクリック可能 */}
                                    {hasDesc ? (
                                        <button
                                            type="button"
                                            className="workspace-update__title"
                                            onClick={() => toggle(m.id)}
                                            aria-expanded={isOpen}
                                        >
                                            {m.update_title}
                                        </button>
                                    ) : (
                                        <span className="workspace-update__title">
                                            {m.update_title}
                                        </span>
                                    )}

                                    {/* 詳細：ある時だけ、開いてる時だけ */}
                                    {hasDesc && isOpen && (
                                        <div className="workspace-update__desc">
                                            {m.update_description}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>

            <section className="workspace-between workspace-sites">
                <h2>サイトを確認</h2>
                <a href="https://hatarakibachi.com" target="_blank" rel="noopener noreferrer">本番サイト ↗</a>
                <a href="https://staging.hatarakibachi.com" target="_blank" rel="noopener noreferrer">検証サイト ↗</a>
                <Link to="tools">外部ツール一覧&emsp;→</Link>
            </section>
        </div>
    );
}
