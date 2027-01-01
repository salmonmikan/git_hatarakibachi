// SortableList.jsx
import React from "react";
import {
    DndContext,
    PointerSensor,
    closestCenter,
    useSensor,
    useSensors,
} from "@dnd-kit/core";
import {
    SortableContext,
    useSortable,
    arrayMove,
    verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import "./SortableList.scss";

/**
 * items: [{ id: string|number, ... }]
 * getId: (item) => string|number  // optional
 * renderItem: (item) => ReactNode
 * onReorder: async ({ activeId, overId, oldIndex, newIndex, nextItems }) => void
 */
export function SortableList({
    items,
    getId = (item) => item.id,
    renderItem,
    onReorder,
    disabled = false,
    activationDistance = 6,
    className,
    style,
}) {
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: { distance: activationDistance },
        })
    );

    const ids = React.useMemo(() => items.map((it) => String(getId(it))), [items, getId]);

    const handleDragEnd = async ({ active, over }) => {
        if (disabled) return;
        if (!over || active.id === over.id) return;

        const activeId = String(active.id);
        const overId = String(over.id);

        const oldIndex = ids.indexOf(activeId);
        const newIndex = ids.indexOf(overId);
        if (oldIndex < 0 || newIndex < 0) return;

        const nextItems = arrayMove(items, oldIndex, newIndex);

        await onReorder?.({
            activeId,
            overId,
            oldIndex,
            newIndex,
            nextItems,
        });
    };

    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
                <div className={className} style={style}>
                    {items.map((item, index) => (
                        <SortableRow key={ids[index]} id={ids[index]} disabled={disabled}>
                            {renderItem(item)}
                            {[-1, 1].map((step) => (
                                <button
                                    key={step}
                                    type="button"
                                    disabled={disabled || index + step < 0 || index + step >= items.length}
                                    aria-label={`${item.name}を${step < 0 ? "上" : "下"}へ移動`}
                                    onClick={() => handleDragEnd({ active: { id: ids[index] }, over: { id: ids[index + step] } })}
                                >
                                    {step < 0 ? "↑" : "↓"}
                                </button>
                            ))}
                        </SortableRow>
                    ))}
                </div>
            </SortableContext>
        </DndContext>
    );
}

function SortableRow({ id, children, disabled }) {
    const {
        setNodeRef,
        setActivatorNodeRef,
        attributes,
        listeners,
        transform,
        transition,
        isDragging,
    } = useSortable({ id, disabled });

    return (
        <div
            ref={setNodeRef}
            className="sortable-row"
            data-dragging={isDragging ? "true" : "false"}
            style={{
                "--sortable-transform": CSS.Transform.toString(transform),
                "--sortable-transition": transition ?? "none",
            }}
        >
            {children}
            <button
                type="button"
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                disabled={disabled}
                onClick={(e) => e.preventDefault()}
                className="sortable-row__handle"
                aria-label="ドラッグで並べ替え"
            >
                ≡
            </button>
        </div>
    );
}
