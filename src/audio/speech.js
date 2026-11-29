// 語音（Web Speech API）：考官口令與考生喊話。
// 考官聲音較低沉、考生較高；瀏覽器沒有中文語音時就只顯示字幕。

export function createSpeech() {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
  const state = { enabled: true, supported: !!synth, voice: null };

  const pickVoice = () => {
    if (!synth) return;
    const vs = synth.getVoices();
    state.voice = vs.find((v) => /zh[-_]TW/i.test(v.lang)) || vs.find((v) => /zh[-_](Hant|HK)/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null;
  };
  if (synth) { pickVoice(); synth.addEventListener?.('voiceschanged', pickVoice); }

  /**
   * @param {string} text
   * @param {'examiner'|'self'} who
   */
  function say(text, who = 'examiner') {
    if (!state.enabled || !synth || !text) return;
    try {
      const u = new SpeechSynthesisUtterance(text.replace(/（.*?）/g, ''));
      u.lang = state.voice?.lang || 'zh-TW';
      if (state.voice) u.voice = state.voice;
      u.pitch = who === 'examiner' ? 0.8 : 1.15;
      u.rate = who === 'examiner' ? 1.0 : 1.1;
      u.volume = 1;
      // 考官口令優先：插隊時先清掉排隊中的喊話
      if (who === 'examiner') synth.cancel();
      synth.speak(u);
    } catch { /* 不支援時只顯示字幕 */ }
  }
  const stop = () => { try { synth?.cancel(); } catch { /* 忽略 */ } };
  return { state, say, stop };
}
