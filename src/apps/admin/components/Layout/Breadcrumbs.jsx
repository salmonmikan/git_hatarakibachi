import { Link, useLocation } from "react-router-dom";
import { navigation } from "./navigation.js";

export default function Breadcrumbs({ busy = false }) {
    const { pathname } = useLocation();
    const [section, id] = pathname.split("/").filter(Boolean);
    const path = "/" + (section ?? "");
    const label = navigation.find(([to]) => to === path)?.[1];
    const steps = [{ to: "/", title: "管理画面" }];
    if (section && label) steps.push({ to: path, title: label });
    if (id) steps.push({ title: id === "new" ? "追加" : "編集" });

    return (
        <nav className="workspace-crumbs" aria-label="パンくず">
            <a href="https://hatarakibachi.com/" target="_blank" rel="noopener noreferrer"
                aria-label="劇団はたらきばち 公式サイト（別タブ）">
                <span>劇団はたらきばち</span>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3 10L12 3l9 7v11h-6v-7H9v7H3z" />
                </svg>
            </a>
            {steps.map(({ to, title }, index) => (
                <span key={title}>
                    <span aria-hidden="true">/</span>
                    {index === steps.length - 1 ? <span aria-current="page">{title}</span>
                        : busy ? <span>{title}</span>
                            : <Link to={to} aria-label={title}><span>{title}</span>
                                {id && index === 0 && <span className="crumb-short" aria-hidden="true">…</span>}
                            </Link>}
                </span>
            ))}
        </nav>
    );
}
