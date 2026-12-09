"use client";
import { Download, Plug, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { desktop, snapshot, toast, updateSettings, useBag } from "@/lib/bag";
import { download, exportBag, importBag } from "@/lib/exporter";
import { testProvider } from "@/lib/llm";
import { Button, Code, Field, inputCls, Segmented } from "./ui";

export function SettingsView() {
  const s = useBag((x) => x.settings);
  const [testing, setTesting] = useState<string | null>(null);
  const [withMedia, setWithMedia] = useState(false);
  const [snapPath, setSnapPath] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const isDesktop = !!desktop();
  useEffect(() => { desktop()?.snapshotPath?.().then(setSnapPath); }, []);

  const mcpConfig = JSON.stringify({ mcpServers: { "1gbagpack": { command: "node", args: ["<repo>/mcp/dist/server.mjs"], env: { BAGPACK_FILE: snapPath ?? "/path/to/bag.json" } } } }, null, 2);

  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="text-[22px] font-semibold tracking-tight">Settings</h1>

      <section className="panel p-5 space-y-4">
        <div>
          <h2 className="text-[15px] font-medium">Judgement model</h2>
          <p className="text-[12.5px] text-muted">Colour, layout, spacing, type metrics and motion are measured by code and cost nothing. A model only judges lineage, component names, stack and font identity. Free by default; a paid model is an opt-in upgrade with your own key.</p>
        </div>
        <Segmented value={s.provider} onChange={(provider) => updateSettings({ provider })} options={[
          { value: "none", label: "Measure only ($0)" }, { value: "ollama", label: "Local Ollama ($0)" }, { value: "claude", label: "Claude (your key)" },
        ]} />
        {s.provider === "ollama" && (
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Ollama URL" hint={<>Start Ollama with <span className="mono">OLLAMA_ORIGINS=*</span> so the browser may call it.</>}><input className={inputCls} value={s.ollamaUrl} onChange={(e) => updateSettings({ ollamaUrl: e.target.value })} /></Field>
            <Field label="Vision model" hint={<>8 GB GPU: <span className="mono">qwen3-vl:8b</span>. Lite mode: <span className="mono">qwen3-vl:2b</span>.</>}><input className={inputCls} value={s.ollamaModel} onChange={(e) => updateSettings({ ollamaModel: e.target.value })} /></Field>
          </div>
        )}
        {s.provider === "claude" && (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Anthropic API key" hint="Stored only in this browser's local database and sent only to api.anthropic.com from your machine."><input type="password" className={inputCls} value={s.claudeKey} placeholder="sk-ant-…" onChange={(e) => updateSettings({ claudeKey: e.target.value })} /></Field>
              <Field label="Model"><input className={inputCls} value={s.claudeModel} onChange={(e) => updateSettings({ claudeModel: e.target.value })} /></Field>
            </div>
            <Field label="API base URL (optional)" hint="Leave empty for api.anthropic.com. Set it to route through your own gateway or proxy."><input className={inputCls} value={s.claudeBaseUrl ?? ""} placeholder="https://api.anthropic.com" onChange={(e) => updateSettings({ claudeBaseUrl: e.target.value.trim() })} /></Field>
            <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={s.blurBeforeUpload} onChange={(e) => updateSettings({ blurBeforeUpload: e.target.checked })} /> Blur text and faces on this device before upload</label>
          </div>
        )}
        <div className="flex items-center gap-3">
          <Button variant="soft" onClick={async () => { setTesting("…"); try { setTesting(await testProvider(s)); } catch (e) { setTesting(`Failed: ${(e as Error).message}`); } }}><Plug size={14} /> Test connection</Button>
          {testing && <span className="text-[12.5px] text-ink-2">{testing}</span>}
        </div>
      </section>

      <section className="panel p-5 space-y-4">
        <h2 className="text-[15px] font-medium">Rebuild verification</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label={`Pass threshold: ${s.threshold.toFixed(2)}`} hint="A rebuild counts as done only at or above this similarity."><input type="range" min={0.6} max={0.97} step={0.01} value={s.threshold} onChange={(e) => updateSettings({ threshold: +e.target.value })} className="w-full accent-[#ff8a3d]" /></Field>
          <Field label={`One-click AI rebuild: ${s.aiRounds ?? 3} round${(s.aiRounds ?? 3) === 1 ? "" : "s"}`} hint="Used by the floating bag's ✨ Rebuild. More rounds = closer match, more tokens."><input type="range" min={1} max={5} value={s.aiRounds ?? 3} onChange={(e) => updateSettings({ aiRounds: +e.target.value })} className="w-full accent-[#ff8a3d]" /></Field>
          <Field label={`Skeleton repair budget: ${s.budget} iterations`}><input type="range" min={1} max={24} value={s.budget} onChange={(e) => updateSettings({ budget: +e.target.value })} className="w-full accent-[#ff8a3d]" /></Field>
        </div>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-[15px] font-medium">Accessibility</h2>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={s.reducedMotion} onChange={(e) => updateSettings({ reducedMotion: e.target.checked })} /> Reduced motion — static bag icon with a progress ring</label>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-[15px] font-medium">Bag export & sync</h2>
        <p className="text-[12.5px] text-muted">No server database. Share a bag as a zip, or sync the folder peer-to-peer (e.g. Syncthing). Shared bags carry no media unless you opt in.</p>
        <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={withMedia} onChange={(e) => setWithMedia(e.target.checked)} /> Include original media</label>
        <div className="flex flex-wrap gap-2">
          <Button variant="soft" onClick={() => exportBag(withMedia)}><Download size={14} /> Export bag (.zip)</Button>
          <Button variant="soft" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import bag</Button>
          <input ref={fileRef} type="file" accept=".zip" className="hidden" onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = "";
            if (!f) return;
            try { const n = await importBag(f); toast(`Imported ${n} reference${n === 1 ? "" : "s"}. Reloading…`, "ok"); setTimeout(() => location.reload(), 700); }
            catch (err) { toast((err as Error).message, "error"); }
          }} />
        </div>
      </section>

      <section className="panel p-5 space-y-3">
        <h2 className="text-[15px] font-medium">Agents (MCP)</h2>
        <p className="text-[12.5px] text-muted">
          Tools: <span className="mono">bag_search · bag_get_genome · bag_rebuild · bag_blend · bag_taste_profile · bag_throw</span>.
          {isDesktop ? <> The desktop app keeps the agent snapshot up to date at <span className="mono text-ink-2">{snapPath}</span>, and <span className="mono">bag_throw</span> drops files straight into this bag.</>
            : <> In the browser, export the agent snapshot and point the server at it. The desktop app keeps it in sync automatically.</>}
        </p>
        {!isDesktop && <Button variant="soft" onClick={() => download("bag.json", JSON.stringify(snapshot(), null, 2), "application/json")}><Download size={14} /> Export agent snapshot (bag.json)</Button>}
        <Code code={mcpConfig} name="claude_desktop_config.json" lang="json" />
        <p className="text-[12px] text-muted">Claude Code: <span className="mono">claude mcp add 1gbagpack -e BAGPACK_FILE={snapPath ?? "/path/to/bag.json"} -- node &lt;repo&gt;/mcp/dist/server.mjs</span></p>
      </section>
    </div>
  );
}
