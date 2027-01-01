import { NavLink, Outlet } from "react-router-dom";
import { useEffect, useMemo, useCallback, useRef, useState } from "react";
import supabase from '@src/utils/supabase.ts'
import BackToTop from "../../../../components/BackToTop";
import ScrollToTop from "../../../../components/ScrollToTop";
import LogoutButton from "../LogoutButton.jsx";
import "../../admin_common.scss";
import "./AdminWorkspace.scss";

const navigation = [
    ["/", "ダッシュボード", "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z"],
    ["/update-info", "更新情報", "M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4"],
    ["/members", "劇団員", "M3 21v-2a6 6 0 0112 0v2 M9 11a4 4 0 100-8 4 4 0 000 8 M16 4q6 3 0 7 M17 14q5 1 4 7", "劇団運営"],
    ["/member-fees", "団員費", "M3 4h18v16H3z M8 7l4 5 4-5 M8 12h8 M8 15h8 M12 12v6"],
    ["/credits", "クレジット", "M3 4h18v16H3z M7 9h10 M7 14h6"],
    ["/analytics", "アクセス解析", "M3 3v18h18 M8 17v-5 M13 17V5 M18 17V9", "分析・ツール"],
    ["/tools", "外部ツール", "M13 3h8v8 M21 3L10 14 M10 5H4v15h15v-6"],
];

function Icon({ path }) {
    return (
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
            <path d={path} />
        </svg>
    );
}

function Navigation({ close }) {
    return (
        <nav className="workspace-nav" aria-label="管理メニュー">
            <div className="workspace-brand">
                <span aria-hidden="true">は</span>はたらきばち
                {close && <button type="button" aria-label="閉じる" onClick={close}><Icon path="M6 6l12 12M18 6L6 18" /></button>}
            </div>
            {navigation.map(([to, label, path, group]) => (
                <div key={to}>
                    {group && <div className="workspace-group">{group}</div>}
                    <NavLink to={to} end={to === "/"} onClick={close}><Icon path={path} />{label}</NavLink>
                </div>
            ))}
        </nav>
    );
}

const initialLists = {
    members: { data: [], loading: true, error: null },
    credits: { data: [], loading: true, error: null },
    updates: { data: [], loading: true, error: null },
    members_affiliation: { data: [], loading: true, error: null },
};

export default function AdminLayout() {
    // listでまとめて管理
    const [lists, setLists] = useState(initialLists);

    const menu = useRef(null);
    useEffect(() => {
        const desktop = window.matchMedia("(min-width: 901px)");
        const closeMenu = () => menu.current?.close();
        desktop.addEventListener("change", closeMenu);
        return () => desktop.removeEventListener("change", closeMenu);
    }, []);

    // 1,prev（今のlists）を受け取る.全体は ...prev でコピー（members/news/credits を全取得）
    // 2,そのうち key（例 "members"）だけを...prev[key] で中身（data/errorなど）を保ったままloading だけ上書き
    const setListLoading = useCallback((key, loading) => {
        setLists((prev) => ({
            ...prev,
            [key]: { ...prev[key], loading },
        }));
    }, []);

    // errorだけ上書き
    const setListError = useCallback((key, error) => {
        setLists((prev) => ({
            ...prev,
            [key]: { ...prev[key], error },
        }));
    }, []);

    // dataだけ上書き
    const setListData = useCallback((key, data) => {
        setLists((prev) => ({
            ...prev,
            [key]: { ...prev[key], data },
        }));
    }, []);

    // UpdateInfoAPI
    const refreshUpdates = useCallback(async () => {
        setListLoading("updates", true);
        setListError("updates", null);

        const res = await supabase
            .from("update_info")
            .select("*")
            .is("deleted_at", null)
            .order("update_date", { ascending: false })
            .limit(1000);

        if (res.error) {
            setListError("updates", res.error.message);
            setListData("updates", []);
            setListLoading("updates", false);
            return;
        }

        setListData("updates", res.data ?? []);
        setListLoading("updates", false);
    }, [setListLoading, setListError, setListData]);

    const addUpdate = useCallback(
        async (payload) => {
            setListLoading("updates", true);
            setListError("updates", null);

            const res = await supabase
                .from("update_info")
                .insert(payload)
                .select("*")
                .single();

            if (res.error) {
                setListError("updates", res.error.message);
                setListLoading("updates", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = [res.data, ...(prev.updates.data ?? [])].sort((a, b) => new Date(b.update_date) - new Date(a.update_date));
                return { ...prev, updates: { ...prev.updates, data: next } };
            });

            setListLoading("updates", false);
            return { data: res.data, error: null };
        },
        [setListLoading, setListError]
    );

    const updateUpdate = useCallback(
        async (id, payload) => {
            setListLoading("updates", true);
            setListError("updates", null);

            const res = await supabase
                .from("update_info")
                .update(payload)
                .eq("id", id)
                .select("*")
                .single();

            if (res.error) {
                setListError("updates", res.error.message);
                setListLoading("updates", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = (prev.updates.data ?? []).map((c) => (c.id === id ? res.data : c));
                return { ...prev, updates: { ...prev.updates, data: next } };
            });

            setListLoading("updates", false);
            return { data: res.data, error: null };
        },
        [setListLoading, setListError]
    );

    const removeUpdate = useCallback(
        async (id) => {
            setListLoading("updates", true);
            setListError("updates", null);

            const res = await supabase
                .from("update_info")
                .update({ deleted_at: new Date().toISOString() })
                .eq("id", id)
                .select("id")
                .single();

            if (res.error) {
                setListError("updates", res.error.message);
                setListLoading("updates", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = (prev.updates.data ?? []).filter((c) => c.id !== id);
                return { ...prev, updates: { ...prev.updates, data: next } };
            });

            setListLoading("updates", false);
            return { data: { id }, error: null };
        },
        [setListLoading, setListError]
    );


    // creditAPI
    const refreshCredits = useCallback(async () => {
        setListLoading("credits", true);
        setListError("credits", null);

        const res = await supabase
            .from("credits")
            .select(`
                *,
                member:members ( id, name )
            `)
            .is("deleted_at", null)
            .order("id", { ascending: true })
            .limit(5000);

        if (res.error) {
            setListError("credits", res.error.message);
            setListData("credits", []);
            setListLoading("credits", false);
            return;
        }

        setListData("credits", res.data ?? []);
        setListLoading("credits", false);
    }, [setListLoading, setListError, setListData]);

    const addCredit = useCallback(
        async (payload) => {
            setListLoading("credits", true);
            setListError("credits", null);

            const res = await supabase
                .from("credits")
                .insert(payload)
                .select("*")
                .single();

            if (res.error) {
                setListError("credits", res.error.message);
                setListLoading("credits", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = [...(prev.credits.data ?? []), res.data].sort((a, b) => a.id - b.id);
                return { ...prev, credits: { ...prev.credits, data: next } };
            });

            setListLoading("credits", false);
            return { data: res.data, error: null };
        },
        [setListLoading, setListError]
    );

    const updateCredit = useCallback(
        async (id, payload) => {
            setListLoading("credits", true);
            setListError("credits", null);

            const res = await supabase
                .from("credits")
                .update(payload)
                .eq("id", id)
                .select("*")
                .single();

            if (res.error) {
                setListError("credits", res.error.message);
                setListLoading("credits", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = (prev.credits.data ?? []).map((c) => (c.id === id ? res.data : c));
                return { ...prev, credits: { ...prev.credits, data: next } };
            });

            setListLoading("credits", false);
            return { data: res.data, error: null };
        },
        [setListLoading, setListError]
    );

    const removeCredit = useCallback(
        async (id) => {
            setListLoading("credits", true);
            setListError("credits", null);

            const res = await supabase
                .from("credits")
                .update({ deleted_at: new Date().toISOString() })
                .eq("id", id)
                .select("id")
                .single();

            if (res.error) {
                setListError("credits", res.error.message);
                setListLoading("credits", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = (prev.credits.data ?? []).filter((c) => c.id !== id);
                return { ...prev, credits: { ...prev.credits, data: next } };
            });

            setListLoading("credits", false);
            return { data: { id }, error: null };
        },
        [setListLoading, setListError]
    );

    // memberAPI
    const refreshMembers = useCallback(async () => {
        setListLoading("members", true);
        setListError("members", null);

        const res = await supabase
            .from("members_admin_view")
            .select("*")
            .order("display_order", { ascending: true })
            .order("id", { ascending: true })
            .is("deleted_at", null)
            .limit(50);

        if (res.error) {
            setListError("members", res.error.message);
            setListData("members", []);
            setListLoading("members", false);
            return;
        }

        setListData("members", res.data ?? []);
        setListLoading("members", false);
    }, [setListLoading, setListError, setListData]);

    const addMembers = useCallback(
        async (payload) => {
            setListLoading("members", true);
            setListError("members", null);

            const res = await supabase
                .from("members")
                .insert(payload)
                // .select("*")
                .single();

            if (res.error) {
                setListError("members", res.error.message);
                setListLoading("members", false);
                return { data: null, error: res.error };
            }

            // setLists((prev) => {
            //     const next = [...(prev.members.data ?? []), res.data].sort((a, b) => a.id - b.id);
            //     return { ...prev, members: { ...prev.members, data: next } };
            // });

            setListLoading("members", false);
            return { data: res.data, error: null };
        },
        [setListLoading, setListError]
    );

    const updateMembers = useCallback(
        async (id, payload) => {
            setListLoading("members", true);
            setListError("members", null);

            const res = await supabase
                .from("members")
                .update(payload)
                .eq("id", id)
                .select("*")
                .single();

            if (res.error) {
                setListError("members", res.error.message);
                setListLoading("members", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = (prev.members.data ?? []).map((c) => (c.id === id ? res.data : c));
                return { ...prev, members: { ...prev.members, data: next } };
            });

            setListLoading("members", false);
            return { data: res.data, error: null };
        },
        [setListLoading, setListError]
    );

    const removeMembers = useCallback(
        async (id) => {
            setListLoading("members", true);
            setListError("members", null);

            const res = await supabase
                .from("members")
                .update({ deleted_at: new Date().toISOString() })
                .eq("id", id)
                .select("id")
                .single();

            if (res.error) {
                setListError("members", res.error.message);
                setListLoading("members", false);
                return { data: null, error: res.error };
            }

            setLists((prev) => {
                const next = (prev.members.data ?? []).filter((c) => c.id !== id);
                return { ...prev, members: { ...prev.members, data: next } };
            });

            setListLoading("members", false);
            return { data: { id }, error: null };
        },
        [setListLoading, setListError]
    );

    // member_affiliation_master
    const loadMembers_affiliation = useCallback(async () => {
        setListLoading("members_affiliation", true);
        setListError("members_affiliation", null);

        const res = await supabase
            .from("member_affiliations")
            .select("*")
            .eq("is_active", true)
            .order("sort_order", { ascending: true })
            .order("code", { ascending: true });

        if (res.error) {
            setListError("members_affiliation", res.error.message);
            setListData("members_affiliation", []);
            setListLoading("members_affiliation", false);
            return;
        }

        setListData("members_affiliation", res.data ?? []);
        setListLoading("members_affiliation", false);
    }, [setListLoading, setListError, setListData]);


    // 一斉取得
    useEffect(() => {
        let alive = true;

        (async () => {
            await Promise.all([
                refreshMembers(),
                refreshCredits(),
                refreshUpdates(),
                loadMembers_affiliation()
            ]);
            if (!alive) return;
        })();

        return () => {
            alive = false;
        };
    }, [
        refreshMembers, 
        refreshCredits,
        refreshUpdates,
        loadMembers_affiliation
        ]);

    const ctx = useMemo(() => {
        // AdminLayout の ctx に lists を入れて Outlet context={ctx} してるから、子側で useAdminCtx()（= useOutletContext() 的なやつ）経由で取れる。
        return {
            // 集約版（これを使うと増えても1箇所）
            lists: {
                // refresh関数も集約する
                members: {
                    ...lists.members,
                    refresh: refreshMembers,
                    add: addMembers,
                    update: updateMembers,
                    remove: removeMembers,
                },
                credits: {
                    ...lists.credits,
                    refresh: refreshCredits,
                    add: addCredit,
                    update: updateCredit,
                    remove: removeCredit,
                },
                updates: {
                    ...lists.updates,
                    refresh: refreshUpdates,
                    add: addUpdate,
                    update: updateUpdate,
                    remove: removeUpdate,
                },
                master: {
                    members_affiliation: {
                        ...lists.members_affiliation,
                        refresh: loadMembers_affiliation,
                    },
                },
            },
            setLists,
        };
    }, [
        lists,
        refreshMembers,
        addMembers,
        updateMembers,
        removeMembers,
        refreshCredits,
        addCredit,
        updateCredit,
        removeCredit,
        refreshUpdates,
        addUpdate,
        updateUpdate,
        removeUpdate,
        loadMembers_affiliation,
    ]);

    return (
        <div className="admin-shell" data-surface="app">
            <ScrollToTop />
            <aside className="workspace-sidebar"><Navigation /></aside>
            <dialog ref={menu} className="workspace-menu" aria-label="管理メニュー"
                onClick={(event) => { if (event.target === event.currentTarget) menu.current.close(); }}>
                <Navigation close={() => menu.current.close()} />
            </dialog>
            <header className="workspace-header">
                <button type="button" aria-label="メニューを開く" aria-haspopup="dialog" onClick={() => menu.current.showModal()}>
                    <Icon path="M2 6h20M2 12h20M2 18h12" />
                </button>
                <span>劇団はたらきばち&emsp;/&emsp;管理画面</span>
                <LogoutButton className="workspace-logout" />
            </header>
            <main className="admin-content"><Outlet context={ctx} /></main>
            <BackToTop />
        </div>
    );
}
