import { useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { request } from "../client";
export function useCommands() {
  const cache = useQueryClient();
  const [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  async function save(
    path: string,
    body: unknown,
    success: string,
    method = "POST",
  ) {
    setPending(true);
    setError("");
    setNotice("");
    try {
      await request(path, method, body);
      await Promise.all(
        ["planning", "dashboard", "goal-history", "eligibility"].map((k) =>
          cache.invalidateQueries({ queryKey: [k] }),
        ),
      );
      setNotice(success);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save.");
      return false;
    } finally {
      setPending(false);
    }
  }
  return { save, pending, error, notice };
}
export type Commands = ReturnType<typeof useCommands>;
export function Section({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="panel plan-section">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
export function fieldData(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return new FormData(e.currentTarget);
}
export function str(d: FormData, key: string) {
  return String(d.get(key) ?? "").trim();
}
export function Button({
  children,
  pending,
}: {
  children: ReactNode;
  pending: boolean;
}) {
  return (
    <button className="primary" disabled={pending}>
      {children}
    </button>
  );
}
export function today(zone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
