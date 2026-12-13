/*
 * OB訪問 質問ノートの「計算だけ」をする部分（画面は触らない）。
 * ブラウザでは window.OB として、テスト（Node）では require() で使う。
 *
 * 画面の中身（状態）はこの形：
 *   { to: 相手の名前, from: 自分の名前, qs: [{ t: 質問, a: 回答 }, ...] }
 * 質問を送る人も、答える人も、同じ画面・同じ状態を使う。
 * 状態はリンクの「#d-（16進数）」の部分に入れて、相手に渡す。
 */
(function (root) {
  "use strict";

  /** 「〇〇さん」の形にする（すでに「さん」等が付いていれば付けない）。 */
  function honor(name) {
    const s = (name || "").trim();
    if (!s) return "";
    return /(さん|様|さま|先輩)$/.test(s) ? s : s + "さん";
  }

  /* ---------- 文字列 ⇔ リンクに入れられる形 ---------- */

  /** 文字列 → 16進数（0-9a-f だけなので、リンクの中で壊れない） */
  function toHex(str) {
    return Array.from(new TextEncoder().encode(str), (b) => b.toString(16).padStart(2, "0")).join("");
  }

  /** 16進数 → 文字列（おかしな文字が混ざっていたらエラー） */
  function fromHex(hex) {
    if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error("16進数ではありません");
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    return new TextDecoder().decode(bytes);
  }

  /** URL の base64 → 文字列（前の形のリンク「#d=」を読むためだけに使う） */
  function fromB64Url(s) {
    let b = s.replace(/-/g, "+").replace(/_/g, "/");
    while (b.length % 4) b += "=";
    const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }

  /* ---------- 状態 ⇔ リンク ---------- */

  /** 空の質問を除いた質問の一覧（前後の空白を取る） */
  function cleanQs(qs) {
    return (qs || [])
      .filter((q) => (q.t || "").trim())
      .map((q) => ({ t: q.t.trim(), a: (q.a || "").trim() }));
  }

  /** 状態をリンクに入れる文字列（16進数）にする。キーは短くするため1文字。 */
  function encodeState(state) {
    const data = {
      v: 2,
      to: (state.to || "").trim(),
      f: (state.from || "").trim(),
      q: cleanQs(state.qs).map((q) => [q.t, q.a]),
    };
    return toHex(JSON.stringify(data));
  }

  /** JSON の中身を状態に直す。v1（前の形：回答なし）と v2 を読める。おかしければ null。 */
  function toState(d) {
    if (!d || !Array.isArray(d.q)) return null;
    const base = { to: String(d.to || ""), from: String(d.f || "") };
    if (d.v === 1) return { ...base, qs: d.q.map((x) => ({ t: String(x[0]), a: "" })) };
    if (d.v === 2) return { ...base, qs: d.q.map((x) => ({ t: String(x[0]), a: String(x[1] || "") })) };
    return null;
  }

  /**
   * リンクの「#」の部分から状態を読み取る。
   * 「#d-16進数」（今の形）と「#d=base64」（前の形）に対応。読めなければ null。
   */
  function decodeHash(hash) {
    const h = hash || "";
    try {
      if (h.startsWith("#d-")) return toState(JSON.parse(fromHex(h.slice(3))));
      if (h.startsWith("#d=")) return toState(JSON.parse(fromB64Url(h.slice(3))));
    } catch (e) {
      return null;
    }
    return null;
  }

  /** 「#」の部分が、この画面のリンクの形をしているか（中身が壊れていても true）。 */
  function isStateHash(hash) {
    return /^#d[=-]/.test(hash || "");
  }

  /**
   * この画面を共有するリンクを作る。base は「ページを置いた場所の URL」。
   * 質問・回答・名前をすべて入れる（受け取った人には、同じ画面がそのまま開く）。
   */
  function buildShareLink(base, state) {
    const clean = (base || "").trim().split("#")[0];
    return `${clean}#d-${encodeState(state)}`;
  }

  /**
   * リンクに添えて送る文。
   * まだ回答がなければ「質問を送る」文、回答があれば「回答を入れた画面を返す」文にする。
   */
  function buildShareMessage(state, link) {
    const qs = cleanQs(state.qs);
    const answered = qs.filter((q) => q.a).length;
    if (answered) {
      return [`回答を入れた画面のリンクです（${qs.length}問中 ${answered}問に回答）。`, "", link].join("\n");
    }
    const me = (state.from || "").trim();
    return [
      honor(state.to) || "（相手の名前）さん",
      `お忙しいところありがとうございます。${me ? me + "です。" : ""}`,
      `お聞きしたいことが${qs.length}問あり、LINEだと長文になってしまうため、質問ごとに回答できる画面にまとめました。`,
      "",
      link,
      "",
      "・各質問の下の回答欄に、一言ずつ入力していただければ十分です。答えやすい質問だけで大丈夫です",
      "・返信したい質問を選んで「LINEで返信」を押すと、質問と回答がセットで届きます",
      "・途中で閉じても、同じスマホならリンクを開き直すと続きから書けます",
      "",
      "どうぞよろしくお願いいたします。",
    ].join("\n");
  }

  /**
   * 選んだ質問と回答を、セットにして1通の返信文にまとめる。回答が空の質問は入れない。
   * 番号は画面に出ている「質問N」の N（並び順）。
   * @param {{from:string, qs:{t:string,a:string}[]}} state
   * @param {number[]} idxs 返信に入れる質問の位置（0から数える）
   */
  function buildSelectedAnswers(state, idxs) {
    const lines = [];
    (state.qs || []).forEach((q, i) => {
      const t = (q.t || "").trim(), a = (q.a || "").trim();
      if (!idxs.includes(i) || !t || !a) return;
      lines.push("", `質問${i + 1}. ${t}`, `→ ${a}`);
    });
    if (!lines.length) return "";
    const who = honor(state.from);
    return `${who ? who + "への" : ""}回答です（${lines.length / 3}問）\n` + lines.join("\n");
  }

  /** LINE の「送る」画面を開く URL（スマホで LINE が開く）。 */
  function lineShareUrl(text) {
    return "https://line.me/R/share?text=" + encodeURIComponent(text);
  }

  const api = {
    honor, toHex, fromHex, encodeState, decodeHash, isStateHash,
    buildShareLink, buildShareMessage, buildSelectedAnswers, lineShareUrl,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.OB = api;
})(typeof window !== "undefined" ? window : globalThis);
