import { useState } from "react";
import FormField from "../FormField.jsx";
import { useAdminCtx } from "../../hooks/useAdminCtx.js";
import EntityEditModal from "../EntityEditModal.jsx";

import "./AdminEditModal.scss";
import "./UpdateCategories.scss";

const DEFAULTS = {
    update_date: new Date().toISOString().split('T')[0],
    update_title: "",
    update_description: "",
    categories: [],
};

const COERCE = {
    update_title: (v) => String(v ?? "").trim(),
    update_description: (v) => String(v ?? "").trim(),
    update_date: (v) => (v ? v : null),
    categories: (v) => {
        if (Array.isArray(v)) return v;
        return String(v ?? "").split(",").map(s => s.trim()).filter(Boolean);
    },
};

function CategoryPicker({ rows, selected, onChange, disabled }) {
    const [draft, setDraft] = useState("");
    const [added, setAdded] = useState([]);
    const options = [...new Set([...rows.flatMap(row => COERCE.categories(row.categories)), ...added, ...selected])];
    const pending = COERCE.categories(draft);

    function addCategories() {
        if (!pending.length) return;
        setAdded([...new Set([...added, ...pending])]);
        onChange([...new Set([...selected, ...pending])]);
        setDraft("");
    }

    return (
        <div className="mem-form__field update-categories">
            <span className="mem-form__label" id="categories-label">カテゴリ</span>
            <details
                onBlur={event => {
                    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                        event.currentTarget.open = false;
                    }
                }}
                onKeyDown={event => {
                    if (event.key === "Escape" && event.currentTarget.open && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        event.currentTarget.open = false;
                        event.currentTarget.querySelector("summary").focus();
                    }
                }}
            >
                <summary className="mem-form__input" aria-labelledby="categories-label categories-value">
                    <span id="categories-value">{selected.join("、") || "選択してください（複数可）"}</span>
                </summary>
                <div className="update-categories__panel">
                    {options.map(category => (
                        <label key={category}>
                            <input
                                type="checkbox"
                                checked={selected.includes(category)}
                                disabled={disabled}
                                onChange={event => onChange(event.target.checked
                                    ? [...selected, category]
                                    : selected.filter(item => item !== category))}
                            />
                            {category}
                        </label>
                    ))}
                    <div className="update-categories__add">
                        <input
                            name="categories"
                            className="mem-form__input"
                            placeholder="新しいカテゴリ"
                            aria-label="新しいカテゴリ"
                            value={draft}
                            disabled={disabled}
                            onChange={event => setDraft(event.target.value)}
                            onKeyDown={event => {
                                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                                    event.preventDefault();
                                    addCategories();
                                }
                            }}
                        />
                        <button type="button" disabled={disabled || !pending.length} onClick={addCategories}>追加</button>
                    </div>
                </div>
            </details>
        </div>
    );
}

export default function UpdateInfoEditModal() {
    const { lists } = useAdminCtx();

    return (
        <EntityEditModal
            list={lists.updates}
            entityName="更新情報"
            defaults={DEFAULTS}
            coerce={COERCE}
            renderFields={({ form, onChange, busy, loading }) => (
                <>
                    <FormField label="更新日">
                        <input
                            type="date"
                            name="update_date"
                            className="mem-form__input"
                            value={form.update_date}
                            onChange={onChange}
                            disabled={busy || loading}
                            required
                        />
                    </FormField>

                    <FormField label="タイトル">
                        <input
                            name="update_title"
                            className="mem-form__input"
                            value={form.update_title}
                            onChange={onChange}
                            disabled={busy || loading}
                            required
                        />
                    </FormField>

                    <FormField label="詳細内容">
                        <textarea
                            name="update_description"
                            className="mem-form__input"
                            value={form.update_description}
                            onChange={onChange}
                            disabled={busy || loading}
                            rows={6}
                        />
                    </FormField>

                    <CategoryPicker
                        rows={lists.updates.data ?? []}
                        selected={COERCE.categories(form.categories)}
                        onChange={(value) => onChange({ target: { name: "categories", value } })}
                        disabled={busy || loading}
                    />
                </>
            )}
        />
    );
}
