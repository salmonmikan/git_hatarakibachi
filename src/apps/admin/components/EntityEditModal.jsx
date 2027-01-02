// src/admin/components/EntityEditModal.jsx
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import Breadcrumbs from "./Layout/Breadcrumbs.jsx";

export default function EntityEditModal({
    list,                 // lists.xxx
    entityName = "Item",
    defaults = {},        // フォーム初期値 (新規/空)
    coerce = {},          // payload整形 (保存時)
    parseId = (id) => Number(id),
    renderFields,         // ({form,onChange,busy,loading,isNew,extras}) => JSX
    renderActions,        // 任意
    extras = {},
    preparePayload,
}) {
    const nav = useNavigate();
    const { id } = useParams();

    const isNew = id === "new";
    const entityId = isNew ? null : parseId(id);

    const { data, loading, error, refresh, add, update, remove } = list;

    const entity = useMemo(() => {
        if (isNew) return null;
        return (data ?? []).find((item) => item.id === entityId) ?? null;
    }, [data, entityId, isNew]);

    const [busy, setBusy] = useState(false);
    const [localError, setLocalError] = useState(null);
    const [form, setForm] = useState(() => ({ ...defaults })); // ←共有参照を避ける

    const onClose = () => nav("..", { replace: true });

    // ESC/背景クリック/スクロール止め
    const dialogRef = useRef(null);
    useEffect(() => {
        const dialog = dialogRef.current;
        const prev = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        dialog.showModal();
        return () => {
            dialog.close();
            document.body.style.overflow = prev;
        };
    }, []);

    // 編集時：defaults を土台に entity を流し込む（null/undefined は defaults に落とす）
    useEffect(() => {
        if (isNew) {
            setForm({ ...defaults });
            return;
        }

        if (!entity) return;

        const next = { ...defaults };
        for (const key of Object.keys(defaults)) {
            const value = entity[key];
            next[key] = value === null || value === undefined ? defaults[key] : value;
        }
        setForm(next);
    // entityのID変更時だけ編集フォームを初期化する。defaults等の変更では再入力を壊さない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [entity?.id]);

    const onChange = (e) => {
        const { name, value } = e.target;
        setForm((prev) => ({ ...prev, [name]: value }));
    };

    const buildPayload = (currentForm) => {
        const payload = { ...currentForm };

        // coerceが指定されてるキーだけ変換
        for (const [key, fn] of Object.entries(coerce)) {
            payload[key] = fn(payload[key], payload);
        }

        // よくある事故防止：空文字だけ残したくない場合に備えてそのまま返す
        return payload;
    };

    const finalizePayload = preparePayload ?? (async (payload) => payload);

    const onSave = async (e) => {
        e.preventDefault();
        setBusy(true);
        setLocalError(null);

        try {
            const basePayload = buildPayload(form);
            const payload = await finalizePayload(basePayload, {
                entity,
                entityId,
                form,
                isNew,
            });
            const res = isNew ? await add(payload) : await update(entityId, payload);

            if (res?.error) {
                setLocalError(res.error.message ?? "保存に失敗しました。");
                setBusy(false);
                return;
            }

            await refresh?.();
            setBusy(false);
            onClose();
        } catch (err) {
            setLocalError(err?.message ?? "保存前の処理に失敗しました。");
            setBusy(false);
        }
    };

    const onDelete = async () => {
        if (isNew || !Number.isFinite(entityId)) return;
        if (!window.confirm("削除しますか？")) return;

        setBusy(true);
        setLocalError(null);

        const res = await remove(entityId);
        if (res?.error) {
            setLocalError(res.error.message ?? "削除に失敗しました。");
            setBusy(false);
            return;
        }

        await refresh?.();
        setBusy(false);
        onClose();
    };

    return (
        <dialog
            ref={dialogRef}
            className="mem-modal"
            aria-label={entityName + (isNew ? "を追加" : "を編集")}
            onCancel={(event) => {
                event.preventDefault();
                if (!busy) onClose();
            }}
            onClick={(event) => {
                if (!busy && event.target === event.currentTarget &&
                    event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
            }}
        >
            <div className="mem-modal__panel">
                <header className="mem-modal__header">
                    <Breadcrumbs busy={busy} />
                    <button className="mem-modal__close" aria-label="閉じる" onClick={onClose} disabled={busy}>
                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeWidth="1.7" />
                        </svg>
                    </button>
                </header>

                {loading && <div className="mem-modal__hint">読み込み中…</div>}

                {(localError || error) && (
                    <div className="mem-modal__error">
                        <div className="mem-modal__errorTitle" role="alert">エラー</div>
                        <div className="mem-modal__errorBody">{String(localError || error)}</div>
                    </div>
                )}

                <form className="mem-form" onSubmit={onSave}>
                    <div className="mem-form__fields">
                        {renderFields({ form, onChange, busy, loading, isNew, extras })}
                    </div>

                    {renderActions ? (
                        renderActions({ busy, loading, isNew, onDelete, onClose })
                    ) : (
                        <div className="mem-form__actions">
                            {!isNew && (
                                <button type="button" className="modal__danger" onClick={onDelete} disabled={busy}>
                                    削除
                                </button>
                            )}
                            <button className="mem-btn mem-btn--ghost" type="button" onClick={onClose} disabled={busy}>
                                キャンセル
                            </button>
                            <button className="mem-btn mem-btn--primary" type="submit" disabled={busy || loading}>
                                {busy ? "保存中…" : "保存"}
                            </button>
                        </div>
                    )}
                </form>
            </div>
        </dialog>
    );
}
