import React, { useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./StudioControls.jsx";
import { matchingRuns } from "./presentation.js";
import { useAnchoredPanel } from "./use-anchored-panel.js";

export default function Picker({
  caption,
  value,
  options,
  onChange,
  searchable = false,
  ...props
}) {
  const { trigger, panel, id, open, setOpen, close } = useAnchoredPanel();
  const list = useRef(null);
  const search = useRef(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const items = query ? matchingRuns(options, query) : options;
  const activeId = items[active] ? id + "-" + active : undefined;
  function show() {
    setQuery("");
    setActive(
      Math.max(
        0,
        options.findIndex((item) => item.value === value),
      ),
    );
    setOpen(true);
  }
  function choose(item) {
    close();
    if (item) onChange(item.value);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const focus =
      search.current && !window.matchMedia("(pointer: coarse)").matches
        ? search.current
        : list.current;
    focus.focus({ preventScroll: true });
  }, [open]);

  useLayoutEffect(() => {
    if (open)
      list.current.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active, open, query]);

  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    const key = event.key;
    if (key === "Tab") {
      if (event.shiftKey && event.target === list.current && search.current)
        return;
      close();
      return;
    }
    if (
      (key === "Home" || key === "End" || key === " ") &&
      event.target === search.current
    )
      return;
    const next = {
      ArrowUp: active - 1,
      ArrowDown: active + 1,
      Home: 0,
      End: items.length - 1,
      PageUp: active - 6,
      PageDown: active + 6,
    }[key];
    if (key === "Escape") close();
    else if (key === "Enter" || key === " ") {
      if (items[active]) choose(items[active]);
    } else if (Number.isInteger(next))
      setActive(Math.max(0, Math.min(items.length - 1, next)));
    else return;
    event.preventDefault();
  }
  const label = props["aria-label"];
  return (
    <>
      <button
        {...props}
        ref={trigger}
        className="picker"
        aria-expanded={open}
        aria-description={options.find((item) => item.value === value)?.label}
        aria-haspopup={searchable ? "dialog" : "listbox"}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
          }
        }}
      >
        <span>{caption}</span>
        <Icon name="down" size={16} />
      </button>
      {open && (
        <div
          ref={panel}
          className={searchable ? "picker-menu run-menu" : "picker-menu"}
          onKeyDown={navigate}
          role={searchable ? "dialog" : undefined}
          aria-label={searchable ? label : undefined}
          id={searchable ? id : undefined}
        >
          {searchable && (
            <label className="picker-search">
              <Icon name="search" />
              <input
                ref={search}
                type="search"
                role="combobox"
                autoComplete="off"
                placeholder="搜索日期或名称"
                aria-label="搜索日期或名称"
                aria-expanded="true"
                aria-controls={id + "-list"}
                aria-activedescendant={activeId}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
              />
            </label>
          )}
          <div
            className="picker-list"
            ref={list}
            tabIndex={-1}
            role="listbox"
            aria-label={label}
            aria-activedescendant={activeId}
            id={searchable ? id + "-list" : id}
          >
            {items.map((item, i) => (
              <div
                key={item.value}
                role="option"
                id={id + "-" + i}
                title={item.name}
                aria-label={
                  item.name ? item.label + " " + item.name : undefined
                }
                aria-selected={value === item.value}
                data-active={active === i}
                onClick={() => choose(item)}
              >
                <span>{item.label}</span>
                {item.detail && <small>{item.detail}</small>}
                {value === item.value && <Icon name="check" size={17} />}
              </div>
            ))}
            {!items.length && <p role="status">没有匹配的跑步</p>}
          </div>
        </div>
      )}
    </>
  );
}
