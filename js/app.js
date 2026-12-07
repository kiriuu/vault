
(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  const SECTIONS = ["beats", "loops", "local"];
  const API = "https://vault-api.ruscianomanuel0.workers.dev";

  const SECTION_INFO = {
    beats: {
      title: "Beats",
      label: "PERSONAL PRODUCTIONS",
      detail: "An archive of beats, sketches and unfinished productions."
    },
    loops: {
      title: "Loops",
      label: "DM to use",
      detail: "A collection of loops, sounds and musical ideas."
    },
    local: {
      title: "Local",
      label: "LOCAL SPACE",
      detail: "Projects stored in this browser."
    }
  };

  const fmtT = (s) =>
    isFinite(s)
      ? Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0")
      : "0:00";

  const fmtD = (d) => {
    if (!d) return "";
    const date = new Date(d + "T00:00:00");
    return isNaN(date) ? d : date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  };

  const uid = () =>
    Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  const hue = (s) =>
    [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

  const plural = (n) => n + (n === 1 ? " track" : " tracks");

  const isAudio = (f) =>
    (f.type || "").startsWith("audio/") ||
    /\.(mp3|wav|m4a|aac|flac|ogg|opus|aiff?)$/i.test(f.name);

  const nameOf = (n) =>
    n.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "untitled";

  const safeName = (name) =>
    String(name || "untitled")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
      .replace(/\s+/g, " ")
      .trim() || "untitled";

  // ---------- storage ----------

  const dbp = new Promise((ok, no) => {
    if (!window.indexedDB) return no(new Error("IndexedDB unavailable"));

    const r = indexedDB.open("vault", 1);

    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("projects")) {
        db.createObjectStore("projects", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("files")) {
        db.createObjectStore("files");
      }
    };

    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

  dbp.catch(() => {});

  const store = (name, mode, fn) =>
    dbp.then((db) => new Promise((ok, no) => {
      const tx = db.transaction(name, mode);
      const req = fn(tx.objectStore(name));

      tx.oncomplete = () => ok(req && req.result);
      tx.onerror = () => no(tx.error);
    }));

  const mem = new Map();

  const saveP = (p) =>
    store("projects", "readwrite", (s) =>
      s.put({
        ...p,
        local: true,
        tracks: p.tracks.map((t) => ({ ...t }))
      })
    ).catch(() => {
      toast("Can't save in this browser");
    });

  const putFile = (id, file) => {
    mem.set(id, file);
    return store("files", "readwrite", (s) => s.put(file, id))
      .catch(() => {});
  };

  // ---------- state ----------

  let cloud = [];
  let loc = [];
  let owner = null;

  try {
    localStorage.removeItem("vault-owner");
  } catch (e) {}

  const editable = (p) => p.local || !!owner;

  const inSec = (s) =>
    [...cloud, ...loc].filter((p) => p.section === s);

  // ---------- worker / github ----------

  const gh = async (method, path, body) => {
    const filePath = path.replace(/^contents\//, "");

    const response = await fetch(API + "/contents/" + filePath, {
      method,
      cache: "no-store",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + (owner?.token || "")
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });

    if (!response.ok) {
      const message = await response.text().catch(() => "");
      throw new Error("GitHub " + response.status + " " + message);
    }

    return response.json();
  };

  const toB64 = (file) =>
    new Promise((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result.split(",")[1]);
      reader.onerror = no;
      reader.readAsDataURL(file);
    });

  async function upload(file) {
    if (file.size > 50e6) throw new Error("File too large");

    const path =
      "audio/" +
      Date.now().toString(36) +
      "-" +
      file.name.replace(/[^\w.-]+/g, "_");

    await gh("PUT", "contents/" + path, {
      message: "Add " + path,
      content: await toB64(file)
    });

    return path;
  }
  
    async function uploadCover(file) {
    if (file.size > 8 * 1024 * 1024) {
      throw new Error("Cover must be smaller than 8 MB");
    }

    const filename = file.name.replace(/[^\w.-]+/g, "_");

    const path =
      "covers/" +
      Date.now().toString(36) +
      "-" +
      filename;

    await gh("PUT", "contents/" + path, {
      message: "Update project cover",
      content: await toB64(file)
    });

    return path;
  }

  async function saveLib() {
    const text = JSON.stringify({
      projects: cloud.map((p) => ({
        id: p.id,
        section: p.section,
        title: p.title,
        note: p.note || "",
        cover: p.cover || "",
        tracks: p.tracks.map(({ id, ...t }) => t)
      }))
    }, null, 2);

    const current = await gh("GET", "contents/library.json").catch((e) => {
      if (String(e.message).includes("404")) return null;
      throw e;
    });

    await gh("PUT", "contents/library.json", {
      message: "Update library",
      content: btoa(unescape(encodeURIComponent(text))),
      sha: current && current.sha
    });
  }

  async function saveProject(p) {
    if (p.local) {
      await saveP(p);
    } else {
      await saveLib();
    }
  }

  const saveTrack = (p) => saveProject(p);

  // ---------- notifications ----------

  let tt = 0;

  function toast(message) {
    const node = $("#toast");
    node.textContent = message;
    node.classList.add("on");

    clearTimeout(tt);
    tt = setTimeout(() => node.classList.remove("on"), 2800);
  }

  // ---------- homepage ----------

  function homeView() {
    const box = el("div", "home");

    box.appendChild(el("div", "home-label", "AN ARCHIVE BY KIRIU"));

    const title = el("h1", "home-title");
    title.appendChild(document.createTextNode("Everything by kiriu, in one place."));
    title.appendChild(el("span", "home-brand", "[vault]"));
    box.appendChild(title);

    box.appendChild(
      el("p", "home-description", "An archive of beats, loops and projects by kiriu.")
    );

    box.appendChild(el("hr", "home-divider"));

    const heading = el("div", "home-section-heading");
    heading.append(
      el("h2", null, "ARCHIVE"),
      el("span", null, "01 — 03")
    );
    box.appendChild(heading);

    const sections = el("div", "home-sections");

    const items = [
      { id: "beats", number: "01", title: "Beats", description: "Personal productions" },
      { id: "loops", number: "02", title: "Loops", description: "DM to use" },
      { id: "local", number: "03", title: "Local", description: "A space for local projects and discoveries." }
    ];

    items.forEach((item) => {
      const a = el("a", "home-section");
      a.href = "#" + item.id;

      const top = el("div", "home-section-top");
      top.append(
        el("span", "home-section-number", item.number),
        el("span", "home-section-arrow", "↗")
      );

      a.append(
        top,
        el("h3", "home-section-title", item.title),
        el("p", "home-section-description", item.description)
      );

      sections.appendChild(a);
    });

    box.appendChild(sections);

    const bottom = el("div", "home-bottom");
    bottom.append(
      el("span", null, "SOUNDS · EXPERIMENTS · PROJECTS"),
      el("span", null, "KIRIU")
    );

    box.appendChild(bottom);
    return box;
  }

  // ---------- navigation ----------

  let sec = "home";
  let proj = null;

  function route() {
    const [s, id] = location.hash.slice(1).split("/");

    if (!s || s === "home") {
      sec = "home";
    } else {
      sec = SECTIONS.includes(s) ? s : "beats";
    }

    proj = sec === "home"
      ? null
      : id
        ? inSec(sec).find((p) => p.id === id) || null
        : null;

    render();
  }

  function render() {
    const tabs = $("#tabs");
    tabs.textContent = "";

    SECTIONS.forEach((s) => {
      const a = el("a", null, s.toUpperCase());
      a.href = "#" + s;

      if (s === sec) a.setAttribute("aria-current", "page");
      tabs.appendChild(a);
    });

    const links = el("a", "external-link", "LINKS ↗");
    links.href = "https://solo.to/kiriu";
    links.target = "_blank";
    links.rel = "noopener noreferrer";
    tabs.appendChild(links);

    const main = $("#main");
    main.textContent = "";

    if (proj) {
      document.title = proj.title + " / " + sec + " [vault]";
      main.appendChild(projectView(proj));
    } else if (sec === "home") {
      document.title = "kiriu / [vault]";
      main.appendChild(homeView());
    } else {
      document.title = SECTION_INFO[sec].title + " / [vault]";
      main.appendChild(gridView());
    }

    upd();
  }

   const cover = (p, cls) => {
    const node = el("div", cls || "cover");
    const h = hue(p.title);

    if (p.cover) {
      const imageURL = p.cover.startsWith("data:image/")
        ? p.cover
        : new URL(p.cover, document.baseURI).href;

      node.style.background =
        `url("${imageURL}") center / cover no-repeat`;
    } else {
      node.style.background =
        `linear-gradient(135deg,hsl(${h} 14% 24%),hsl(${(h + 50) % 360} 18% 11%))`;
    }

    return node;
  };

  // ---------- project grid ----------

  function gridView() {
    const box = el("div");
    const info = SECTION_INFO[sec];
    const intro = el("div", "section-intro");

    intro.append(
      el("p", "section-label", info.label),
      el("h1", null, info.title),
      el("p", null, info.detail)
    );

    box.appendChild(intro);

    if (sec === "local") {
      box.appendChild(
        el("p", "hint", "Local projects are stored in this browser only.")
      );
    }

    const grid = el("div", "grid");
    box.appendChild(grid);

    inSec(sec).forEach((p) => {
      const a = el("a", "card");
      a.href = "#" + sec + "/" + p.id;

      a.append(
        cover(p),
        el("div", "c-title", p.title),
        el("div", "c-meta", plural(p.tracks.length))
      );

      grid.appendChild(a);
    });

    const add = el("label", "card add");
    const inp = el("input");
    inp.type = "file";
    inp.multiple = true;
    inp.accept = "audio/*";

    inp.addEventListener("change", () => {
      addFiles(inp.files);
      inp.value = "";
    });

    add.append(
      el("div", "cover", "+"),
      el("div", "c-title", "Add audio"),
      el("div", "c-meta", "or drop files here"),
      inp
    );

    if (sec === "local" || owner) grid.appendChild(add);

    if (!inSec(sec).length) {
      grid.appendChild(el("p", "empty", "Nothing here yet."));
    }

    return box;
  }

  // ---------- editing helpers ----------

  function canEdit(p) {
    return !!p && editable(p);
  }

  function styleEditorInput(input) {
    input.style.width = "100%";
    input.style.boxSizing = "border-box";
    input.style.background = "#171718";
    input.style.color = "var(--text, #e9e7e4)";
    input.style.border = "1px solid var(--line, #262628)";
    input.style.borderRadius = "4px";
    input.style.padding = "9px 10px";
    input.style.font = "inherit";
    return input;
  }

  function makeField(labelText, value, type) {
    const wrap = el("label", "track-edit-field");
    const label = el("span", null, labelText);
    const input = el("input");

    input.type = type || "text";
    input.value = value == null ? "" : value;

    wrap.append(label, input);
    return { wrap, input };
  }

  async function commitProjectTitle(p, input, heading, oldTitle) {
    const next = input.value.trim();

    if (!next || next === oldTitle) {
      heading.textContent = oldTitle;
      return;
    }

    p.title = next;
    heading.textContent = next;
    document.title = next + " / " + sec + " [vault]";

    try {
      await saveProject(p);
      toast("Project renamed");
      render();
    } catch (e) {
      p.title = oldTitle;
      heading.textContent = oldTitle;
      toast("Could not save project name");
    }
  }

  // ---------- file download ----------

  async function getTrackFile(track) {
    const cached = mem.get(track.id);
    if (cached) return cached;

    if (track.file) {
      const url = new URL(track.file, document.baseURI);
      const response = await fetch(url.href);

      if (!response.ok) {
        throw new Error("Could not load audio file");
      }

      return new File(
        [await response.blob()],
        safeName(track.title) + getExtension(track.file),
        { type: response.headers.get("content-type") || "application/octet-stream" }
      );
    }

    const localFile = await store("files", "readonly", (s) => s.get(track.id))
      .catch(() => null);

    if (!localFile) throw new Error("File not found in this browser");
    return localFile;
  }

  function getExtension(path) {
    const match = String(path || "").match(/\.[a-z0-9]+$/i);
    return match ? match[0] : "";
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = el("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function downloadOriginal(track) {
    const file = await getTrackFile(track);
    downloadBlob(file, safeName(track.title) + getExtension(file.name));
  }

  // ---------- audio conversion ----------

  let ffmpegInstance = null;
  let ffmpegLoading = null;
 
async function getFFmpeg() {
  if (ffmpegInstance) return ffmpegInstance;
  if (ffmpegLoading) return ffmpegLoading;

  ffmpegLoading = (async () => {
    toast("Loading audio converter...");

    const { FFmpeg } = await import(
      "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm/index.js"
    );

    const { toBlobURL } = await import(
      "https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.2/dist/esm/index.js"
    );

    const ffmpeg = new FFmpeg();

    const base =
      "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd";

    const classWorkerURL = await toBlobURL(
      "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.15/dist/esm/worker.js",
      "text/javascript"
    );

    await ffmpeg.load({
      classWorkerURL,
      coreURL: await toBlobURL(
        base + "/ffmpeg-core.js",
        "text/javascript"
      ),
      wasmURL: await toBlobURL(
        base + "/ffmpeg-core.wasm",
        "application/wasm"
      )
    });

    ffmpegInstance = ffmpeg;
    return ffmpeg;
  })();

  try {
    return await ffmpegLoading;
  } catch (e) {
    ffmpegLoading = null;
    throw e;
  }
}

  async function convertAudio(track, format) {
    const file = await getTrackFile(track);

    if (format === "wav") {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error("Audio conversion is not supported");

      const context = new AudioContextClass();

      try {
        const decoded = await context.decodeAudioData(
          await file.arrayBuffer()
        );

        const channels = decoded.numberOfChannels;
        const sampleRate = decoded.sampleRate;
        const frames = decoded.length;
        const bytesPerSample = 2;
        const dataSize = frames * channels * bytesPerSample;
        const buffer = new ArrayBuffer(44 + dataSize);
        const view = new DataView(buffer);

        const writeString = (offset, value) => {
          for (let i = 0; i < value.length; i++) {
            view.setUint8(offset + i, value.charCodeAt(i));
          }
        };

        writeString(0, "RIFF");
        view.setUint32(4, 36 + dataSize, true);
        writeString(8, "WAVE");
        writeString(12, "fmt ");
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, channels, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * channels * bytesPerSample, true);
        view.setUint16(32, channels * bytesPerSample, true);
        view.setUint16(34, 16, true);
        writeString(36, "data");
        view.setUint32(40, dataSize, true);

        const channelData = [];
        for (let c = 0; c < channels; c++) {
          channelData.push(decoded.getChannelData(c));
        }

        let offset = 44;

        for (let i = 0; i < frames; i++) {
          for (let c = 0; c < channels; c++) {
            const sample = Math.max(-1, Math.min(1, channelData[c][i]));
            const value = sample < 0
              ? sample * 0x8000
              : sample * 0x7fff;

            view.setInt16(offset, value, true);
            offset += 2;
          }
        }

        return new Blob([buffer], { type: "audio/wav" });
      } finally {
        await context.close();
      }
    }

    const ffmpeg = await getFFmpeg();
    const inputName = "input" + (getExtension(file.name) || ".audio");
    const outputName = "output." + format;

    await ffmpeg.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));

    const args = format === "mp3"
      ? ["-i", inputName, "-vn", "-codec:a", "libmp3lame", "-q:a", "2", outputName]
      : ["-i", inputName, "-vn", "-codec:a", "flac", outputName];

    await ffmpeg.exec(args);

    const data = await ffmpeg.readFile(outputName);

    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});

    return new Blob([data], {
      type: format === "mp3" ? "audio/mpeg" : "audio/flac"
    });
  }

  async function downloadConverted(track, format, button) {
    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Converting...";

    try {
      const blob = await convertAudio(track, format);
      downloadBlob(blob, safeName(track.title) + "." + format);
      toast("Download ready");
    } catch (e) {
      console.error(e);
      toast("Conversion failed: " + (e.message || "unknown error"));
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }

  // ---------- project ZIP ----------

  async function downloadProjectZip(p, button) {
    if (!window.JSZip) {
      toast("ZIP library not loaded");
      return;
    }

    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Preparing...";

    try {
      const zip = new JSZip();
      const folder = zip.folder(safeName(p.title));
      const usedNames = new Set();

      for (let i = 0; i < p.tracks.length; i++) {
        const track = p.tracks[i];

        button.textContent = "Adding " + (i + 1) + "/" + p.tracks.length;

        const file = await getTrackFile(track);
        let filename = safeName(track.title) + getExtension(file.name);

        if (!getExtension(filename)) filename += ".audio";

        const base = filename.replace(/\.[^.]+$/, "");
        const ext = getExtension(filename);
        let unique = filename;
        let n = 2;

        while (usedNames.has(unique.toLowerCase())) {
          unique = base + " (" + n++ + ")" + ext;
        }

        usedNames.add(unique.toLowerCase());
        folder.file(unique, file);
      }

      const readme = [
        p.title,
        "kiriu / [vault]",
        "",
        "Tracks: " + p.tracks.length,
        "",
        ...p.tracks.map((t, i) => {
          const details = [
            t.bpm ? t.bpm + " BPM" : "",
            t.key || "",
            t.version || "",
            t.date || ""
          ].filter(Boolean).join(" · ");

          return (i + 1) + ". " + t.title + (details ? " — " + details : "");
        })
      ].join("\n");

      folder.file("README.txt", readme);

      button.textContent = "Creating ZIP...";

      const blob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 5 }
      });

      downloadBlob(blob, safeName(p.title) + ".zip");
      toast("Project ZIP ready");
    } catch (e) {
      console.error(e);
      toast("Could not create project ZIP");
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }


  // ---------- track menu ----------

  function makeTrackMenu(p, t, i) {
    const wrap = el("div", "track-menu-wrap");

    const trigger = el("button", "track-more-button", "···");
    trigger.type = "button";
    trigger.title = "Track options";
    trigger.setAttribute("aria-label", "Track options");
    trigger.setAttribute("aria-expanded", "false");

    const menu = el("div", "track-menu");
    menu.hidden = true;

    trigger.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();

      document.querySelectorAll(".track-menu").forEach((other) => {
        if (other !== menu) {
          other.hidden = true;
          other.previousElementSibling?.setAttribute("aria-expanded", "false");
        }
      });

      menu.hidden = !menu.hidden;
      trigger.setAttribute("aria-expanded", String(!menu.hidden));
    });

    if (canEdit(p)) {
      const edit = el("button", null, "Edit details");
      edit.type = "button";

      edit.addEventListener("click", (e) => {
        e.stopPropagation();
        menu.hidden = true;
        trigger.setAttribute("aria-expanded", "false");

        const editor = wrap.parentElement.querySelector(".track-editor");

        if (editor) {
          editor.hidden = !editor.hidden;
        }
      });

      menu.appendChild(edit);
    }

    const download = el("button", null, "Download");
    download.type = "button";

    download.addEventListener("click", async (e) => {
      e.stopPropagation();
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      download.disabled = true;

      try {
        await downloadOriginal(t);
        toast("Download ready");
      } catch (err) {
        console.error("Download failed:", err);
        toast("Download failed: file unavailable");
      } finally {
        download.disabled = false;
      }
    });

    menu.appendChild(download);

    if (canEdit(p)) {
      menu.appendChild(el("div", "track-menu-divider"));

      const remove = el("button", "danger", "Remove track");
      remove.type = "button";

      remove.addEventListener("click", (e) => {
        e.stopPropagation();
        menu.hidden = true;
        trigger.setAttribute("aria-expanded", "false");
        removeTrack(p, i);
      });

      menu.appendChild(remove);
    }

    wrap.append(trigger, menu);
    return wrap;
  }


  // ---------- track editor ----------

  function makeTrackEditor(p, t) {
    const editor = el("div", "track-editor");
    editor.hidden = true;

    const heading = el("div", "track-editor-heading");
    heading.appendChild(
      el("span", null, "Edit track details")
    );

    const grid = el("div", "track-editor-grid");

    const titleField = makeField("Title", t.title);
    const versionField = makeField("Version", t.version);
    const bpmField = makeField("BPM", t.bpm, "number");
    const keyField = makeField("Key", t.key);
    const dateField = makeField("Date", t.date, "date");

    [
      titleField,
      versionField,
      bpmField,
      keyField,
      dateField
    ].forEach((field) => {
      grid.appendChild(field.wrap);
    });

    const buttons = el("div", "track-edit-actions");

    const save = el("button", null, "Save changes");
    const cancel = el("button", null, "Cancel");

    save.type = "button";
    cancel.type = "button";

    save.addEventListener("click", async () => {
      const old = { ...t };

      const nextTitle = titleField.input.value.trim();
      const nextBpm = bpmField.input.value.trim();

      if (!nextTitle) {
        toast("Track title cannot be empty");
        titleField.input.focus();
        return;
      }

      if (nextBpm && !/^\d+(\.\d+)?$/.test(nextBpm)) {
        toast("Invalid BPM");
        bpmField.input.focus();
        return;
      }

      t.title = nextTitle;
      t.bpm = nextBpm;
      t.key = keyField.input.value.trim();
      t.version = versionField.input.value.trim();
      t.date = dateField.input.value;

      save.disabled = true;
      cancel.disabled = true;
      save.textContent = "Saving...";

      try {
        await saveTrack(p);

        toast("Track updated");
        render();
      } catch (e) {
        Object.assign(t, old);

        save.disabled = false;
        cancel.disabled = false;
        save.textContent = "Save changes";

        toast("Could not save track details");
      }
    });

    cancel.addEventListener("click", () => {
      editor.hidden = true;
    });

    buttons.append(save, cancel);

    editor.append(
      heading,
      grid,
      buttons
    );

    return editor;
  }

    // ---------- project cover editor ----------

  function makeCoverControl(p, coverNode) {
    coverNode.style.position = "relative";

    const button = el("button", null, "Change cover");
    button.type = "button";

    Object.assign(button.style, {
      position: "absolute",
      bottom: "10px",
      left: "10px",
      zIndex: "2",
      padding: "8px 11px",
      background: "rgba(14,14,15,.85)",
      color: "#e9e7e4",
      border: "1px solid #444",
      borderRadius: "4px",
      font: "inherit",
      fontSize: "11px",
      cursor: "pointer"
    });

    const input = el("input");
    input.type = "file";
    input.accept = ".png,.jpg,.jpeg,image/png,image/jpeg";
    input.hidden = true;

    button.addEventListener("click", (e) => {
      e.stopPropagation();
      input.click();
    });

    input.addEventListener("change", async () => {
      const file = input.files[0];
      if (!file) return;

      const validType = ["image/png", "image/jpeg"].includes(file.type);
      const validExtension = /\.(png|jpe?g)$/i.test(file.name);

      if (!validType || !validExtension) {
        toast("Choose a PNG or JPG image");
        input.value = "";
        return;
      }

      if (file.size > 8 * 1024 * 1024) {
        toast("Image must be smaller than 8 MB");
        input.value = "";
        return;
      }

      const oldCover = p.cover || "";

      button.disabled = true;
      button.textContent = "Saving...";

      try {
        if (p.local) {
          p.cover = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
        } else {
          p.cover = await uploadCover(file);
        }

        await saveProject(p);

        toast("Cover updated");
        render();
      } catch (e) {
        console.error("Cover update failed:", e);
        p.cover = oldCover;
        button.disabled = false;
        button.textContent = "Change cover";
        toast("Could not save cover");
      } finally {
        input.value = "";
      }
    });

    coverNode.append(button, input);
  }
  
  // ---------- project page ----------

  function projectView(p) {
    const box = el("div");

    const back = el("a", "back", "Back to " + sec);
    back.href = "#" + sec;
    box.appendChild(back);

    const head = el("div", "p-head");
    const info = el("div");
    const title = el("h1", null, p.title);

    if (canEdit(p)) {
      title.title = "Click to rename";

      title.addEventListener("click", () => {
        if (title.querySelector("input")) return;

        const oldTitle = p.title;
        const input = el("input");
        input.type = "text";
        input.value = oldTitle;
        input.setAttribute("aria-label", "Project title");
        styleEditorInput(input);

        title.textContent = "";
        title.appendChild(input);
        input.focus();
        input.select();

        let finished = false;

        const finish = () => {
          if (finished) return;
          finished = true;
          commitProjectTitle(p, input, title, oldTitle);
        };

        input.addEventListener("blur", finish);

        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") input.blur();

          if (e.key === "Escape") {
            finished = true;
            title.textContent = oldTitle;
          }
        });
      });
    }

    info.appendChild(title);

    const dates = p.tracks.map((t) => t.date).filter(Boolean).sort();

    info.appendChild(
      el(
        "div",
        "p-meta",
        plural(p.tracks.length) +
          (dates.length ? ", updated " + fmtD(dates[dates.length - 1]) : "")
      )
    );

    if (p.note) info.appendChild(el("p", "p-note", p.note));

    const actions = el("div", "p-actions");

    if (canEdit(p)) {
      const label = el("label", null, "Add tracks");
      const input = el("input");

      input.type = "file";
      input.multiple = true;
      input.accept = "audio/*";

      input.addEventListener("change", () => {
        addFiles(input.files);
        input.value = "";
      });

      label.appendChild(input);
      actions.appendChild(label);

      const del = el("button", null, "Delete project");
      del.type = "button";
      del.addEventListener("click", () => removeProject(p));
      actions.appendChild(del);
    }

    const zip = el("button", "zip-button", "Download project ZIP");
    zip.type = "button";
    zip.addEventListener("click", () => downloadProjectZip(p, zip));
    actions.appendChild(zip);

    info.appendChild(actions);

    const projectCover = cover(p);
    if (canEdit(p)) makeCoverControl(p, projectCover);
    head.append(projectCover, info);
    box.appendChild(head);

    const ul = el("ul", "tracks");

    p.tracks.forEach((t, i) => {
      const li = el("li", "row");
      const b = el("button", "track");

      b.type = "button";
      b.dataset.id = t.id;

      b.append(
        el("span", "mark"),
        el("span", "t-title", t.title)
      );

      const meta = el("span", "t-info");

      [
        t.version,
        t.bpm ? t.bpm + " bpm" : "",
        t.key,
        t.date ? fmtD(t.date) : ""
      ].filter(Boolean).forEach((x) => {
        meta.appendChild(el("span", null, x));
      });

      b.appendChild(meta);

      b.addEventListener("click", () =>
        curP === p && curI === i ? toggle() : select(p, i)
      );

      li.appendChild(b);

      li.appendChild(makeTrackMenu(p, t, i));
      li.appendChild(makeTrackEditor(p, t));

      ul.appendChild(li);
    });

    if (!p.tracks.length) {
      ul.appendChild(el("li", "empty", "No tracks in this project yet."));
    }

    box.appendChild(ul);
    return box;
  }

  // ---------- player UI ----------

  let curP = null;
  let curI = -1;
  let blobUrl = "";
  let peaks = null;
  let raf = 0;
  let drag = false;
  let token = 0;

  const peaksCache = new Map();

  const audio = new Audio();
  audio.preload = "metadata";

  const player = $("#player");
  const wave = $("#wave");
  const canvas = $("#canvas");
  const ctx = canvas.getContext("2d");

  const cs = getComputedStyle(document.documentElement);
  const C_ON = cs.getPropertyValue("--text").trim();
  const C_OFF = cs.getPropertyValue("--faint").trim();

  function upd() {
    const current = curP && curP.tracks[curI];

    document.querySelectorAll(".track").forEach((button) => {
      const on = !!current && button.dataset.id === current.id;
      button.classList.toggle("is-current", on);
      button.classList.toggle("is-playing", on && !audio.paused);
    });

    player.classList.toggle("is-playing", !audio.paused);

    $("#toggle").setAttribute(
      "aria-label",
      audio.paused ? "Play" : "Pause"
    );
  }

  // ---------- add / remove ----------

  async function addFiles(list) {
    const files = [...list].filter(isAudio);

    if (!files.length) return toast("No audio files found");

    const inCloud = sec !== "local";

    if (inCloud && !owner) {
      return toast("Only the owner can add to " + sec + ". Use Local instead.");
    }

    const target = proj && editable(proj) ? proj : null;

    const makeTrack = (file) => ({
      id: uid(),
      title: nameOf(file.name),
      date: new Date().toISOString().slice(0, 10),
      version: "",
      bpm: "",
      key: ""
    });

    try {
      if (inCloud) toast("Uploading...");

      for (const file of files) {
        const track = makeTrack(file);
        mem.set(track.id, file);

        if (inCloud) {
          track.file = await upload(file);
        } else {
          await putFile(track.id, file);
        }

        if (target) {
          target.tracks.push(track);
        } else {
          const project = {
            id: uid(),
            section: sec,
            title: track.title,
            created: Date.now(),
            local: !inCloud,
            tracks: [track]
          };

          (inCloud ? cloud : loc).unshift(project);

          if (!inCloud) await saveP(project);
        }
      }

      if (target && !inCloud) await saveP(target);
      if (inCloud) await saveLib();

    } catch (e) {
      console.error(e);
      return toast("Upload failed: check permissions, Worker and file size");
    }

    toast(
      target
        ? "Added " + plural(files.length) + " to " + target.title
        : files.length === 1
          ? "Created a project in " + sec
          : "Created " + files.length + " projects in " + sec
    );

    render();
  }

  async function dropFiles(p, tracks) {
    for (const t of tracks) {
      mem.delete(t.id);

      if (p.local) {
        await store("files", "readwrite", (s) => s.delete(t.id))
          .catch(() => {});
      } else if (t.file) {
        try {
          const file = await gh("GET", "contents/" + t.file);

          await gh("DELETE", "contents/" + t.file, {
            message: "Remove " + t.file,
            sha: file.sha
          });
        } catch (e) {
          console.warn("Could not delete audio file", e);
        }
      }
    }
  }

  async function removeTrack(p, i) {
    if (!confirm("Remove “" + p.tracks[i].title + "”?")) return;

    const [track] = p.tracks.splice(i, 1);
    await dropFiles(p, [track]);

    if (curP === p && curI === i) {
      audio.pause();
      curP = null;
      curI = -1;
      document.body.classList.remove("has-player");
    } else if (curP === p && curI > i) {
      curI--;
    }

    if (!p.tracks.length) return removeProject(p, true);

    try {
      await saveProject(p);
    } catch (e) {
      toast("Could not update the library");
    }

    render();
  }

  async function removeProject(p, silent) {
    if (!silent && !confirm("Delete “" + p.title + "” and its files?")) {
      return;
    }

    await dropFiles(p, p.tracks);

    if (p.local) {
      await store("projects", "readwrite", (s) => s.delete(p.id))
        .catch(() => {});
      loc = loc.filter((x) => x !== p);
    } else {
      cloud = cloud.filter((x) => x !== p);

      try {
        await saveLib();
      } catch (e) {
        toast("Could not update the library");
      }
    }

    if (curP === p) {
      audio.pause();
      curP = null;
      curI = -1;
      document.body.classList.remove("has-player");
    }

    location.hash = "#" + p.section;
    route();
  }

  // ---------- drag and drop ----------

  const dz = $("#drop");
  let dc = 0;

  const hasFiles = (e) =>
    [...((e.dataTransfer && e.dataTransfer.types) || [])].includes("Files");

  addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;

    e.preventDefault();
    dc++;

    $("#drop-text").textContent =
      sec !== "local" && !owner
        ? "Only the owner can add to " + sec + ". Use Local."
        : proj && editable(proj)
          ? "Drop to add to " + proj.title
          : "Drop to create projects in " + sec;

    dz.hidden = false;
  });

  addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;

    dc = Math.max(0, dc - 1);
    if (!dc) dz.hidden = true;
  });

  addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });

  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;

    e.preventDefault();
    dc = 0;
    dz.hidden = true;
    addFiles(e.dataTransfer.files);
  });

  // ---------- audio player ----------

  async function select(p, i) {
    const track = p.tracks[i];
    if (!track) return;

    let url;
    let file = mem.get(track.id);

    if (!file && track.file) {
      url = encodeURI(track.file);
    } else {
      file =
        file ||
        (await store("files", "readonly", (s) => s.get(track.id))
          .catch(() => null));

      if (!file) return toast("File not found in this browser");

      if (blobUrl) URL.revokeObjectURL(blobUrl);
      url = blobUrl = URL.createObjectURL(file);
    }

    curP = p;
    curI = i;

    audio.src = url;
    audio.play().catch(() => {});

    $("#now-title").textContent = track.title;
    $("#now-project").textContent = p.title;

    document.body.classList.add("has-player");

    peaks = null;
    draw();
    loadPeaks(url, track.id);
    upd();
  }

  function toggle() {
    if (!curP) {
      const p = proj || inSec(sec)[0];
      if (p && p.tracks.length) select(p, 0);
      return;
    }

    audio.paused
      ? audio.play().catch(() => {})
      : audio.pause();
  }

  const step = (d) => {
    if (curP && curP.tracks[curI + d]) select(curP, curI + d);
  };

  audio.addEventListener("play", () => {
    upd();
    cancelAnimationFrame(raf);
    tick();
  });

  audio.addEventListener("pause", () => {
    upd();
    draw();
  });

  audio.addEventListener("loadedmetadata", () => {
    time();
    draw();
  });

  audio.addEventListener("ended", () => {
    if (curP && curP.tracks[curI + 1]) {
      step(1);
    } else {
      upd();
      draw();
    }
  });

  audio.addEventListener("error", () => {
    $("#time").textContent = "file not found";
    upd();
  });

  $("#toggle").addEventListener("click", toggle);
  $("#prev").addEventListener("click", () =>
    audio.currentTime > 3 ? (audio.currentTime = 0) : step(-1)
  );
  $("#next").addEventListener("click", () => step(1));

  function tick() {
    draw();
    time();
    if (!audio.paused) raf = requestAnimationFrame(tick);
  }

  function time() {
    if (audio.error) return;

    $("#time").textContent =
      fmtT(audio.currentTime) + " / " + fmtT(audio.duration);

    wave.setAttribute(
      "aria-valuenow",
      String(
        audio.duration
          ? Math.round((audio.currentTime / audio.duration) * 100)
          : 0
      )
    );
  }

  async function loadPeaks(url, key) {
    const currentToken = ++token;

    if (peaksCache.has(key)) {
      peaks = peaksCache.get(key);
      draw();
      return;
    }

    try {
      const buffer = await (await fetch(url)).arrayBuffer();
      if (buffer.byteLength > 40e6) return;

      const ac = new (window.AudioContext || window.webkitAudioContext)();
      const data = (await ac.decodeAudioData(buffer)).getChannelData(0);
      await ac.close();

      const n = 300;
      const size = Math.floor(data.length / n) || 1;
      const stride = Math.max(1, Math.floor(size / 64));
      const out = new Float32Array(n);

      let max = 0;

      for (let i = 0; i < n; i++) {
        let m = 0;

        for (
          let j = i * size;
          j < (i + 1) * size && j < data.length;
          j += stride
        ) {
          m = Math.max(m, Math.abs(data[j]));
        }

        out[i] = m;
        max = Math.max(max, m);
      }

      if (max) {
        for (let i = 0; i < n; i++) out[i] /= max;
      }

      peaksCache.set(key, out);

      if (currentToken === token) {
        peaks = out;
        draw();
      }
    } catch (e) {}
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;

    if (!w || !h) return;

    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const count = Math.floor(w / 4);
    const progress = audio.duration
      ? audio.currentTime / audio.duration
      : 0;

    for (let i = 0; i < count; i++) {
      const height = Math.max(
        2,
        (peaks ? peaks[Math.floor((i / count) * peaks.length)] : 0.05) * h
      );

      ctx.fillStyle = i / count < progress ? C_ON : C_OFF;
      ctx.fillRect(i * 4, (h - height) / 2, 2, height);
    }
  }

  new ResizeObserver(draw).observe(wave);

  const seek = (e) => {
    if (!audio.duration) return;

    const rect = wave.getBoundingClientRect();

    audio.currentTime =
      Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) *
      audio.duration;

    draw();
    time();
  };

  wave.addEventListener("pointerdown", (e) => {
    drag = true;
    wave.setPointerCapture(e.pointerId);
    seek(e);
  });

  wave.addEventListener("pointermove", (e) => {
    if (drag) seek(e);
  });

  wave.addEventListener("pointerup", () => {
    drag = false;
  });

  wave.addEventListener("pointercancel", () => {
    drag = false;
  });

  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const tag = e.target.tagName;

    if (
      e.code === "Space" &&
      tag !== "BUTTON" &&
      tag !== "INPUT" &&
      tag !== "A"
    ) {
      e.preventDefault();
      toggle();
    } else if (
      (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
      audio.duration &&
      tag !== "INPUT"
    ) {
      audio.currentTime = Math.min(
        audio.duration,
        Math.max(0, audio.currentTime + (e.key === "ArrowRight" ? 5 : -5))
      );

      draw();
      time();
    }
  });

  // ---------- owner login ----------

  addEventListener("hashchange", route);

  const ob = $("#owner");

  const ownerLabel = () => {
    ob.textContent = owner ? "Owner mode on, log out" : "Owner login";
  };

  ob.addEventListener("click", async () => {
    if (owner) {
      owner = null;
      ownerLabel();
      route();
      toast("Owner mode disabled");
      return;
    }

    const password = prompt("Owner password");
    if (!password) return;

    toast("Checking password...");

    try {
      const response = await fetch(API + "/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password })
      });

      if (!response.ok) throw new Error("Invalid password");

      const data = await response.json();
      if (!data.token) throw new Error("Missing session token");

      owner = { token: data.token };

      ownerLabel();
      route();
      toast("Owner mode activated");

    } catch (e) {
      owner = null;
      ownerLabel();
      toast("Login failed: check your password");
    }
  });

  // Close menus when clicking elsewhere

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".track-menu-wrap")) {
      document.querySelectorAll(".track-menu").forEach((menu) => {
        menu.hidden = true;
        menu.previousElementSibling?.setAttribute("aria-expanded", "false");
      });
    }
  });

  ownerLabel();
  route();

  // ---------- load public library ----------

  fetch("library.json", { cache: "no-store" })
    .then((r) => r.ok ? r.json() : { projects: [] })
    .catch(() => ({ projects: [] }))
    .then((data) => {
      cloud = (data.projects || []).map((p) => ({
        ...p,
        local: false,
        tracks: p.tracks || []
      }));

      cloud.forEach((p) => {
        p.tracks.forEach((t, i) => {
          t.id = t.id || p.id + "-" + i;
        });
      });

      route();
    });

  // ---------- load local projects ----------

  store("projects", "readonly", (s) => s.getAll())
    .catch(() => [])
    .then((rows) => {
      loc = (rows || [])
        .map((p) => ({
          ...p,
          local: true,
          section: "local",
          tracks: p.tracks || []
        }))
        .sort((a, b) => b.created - a.created);

      route();
    });

})();
