// Spontalearn app logic (cards 47-48).
//
// State, screens, the verdict mapping and rendering live here, compiled to
// WebAssembly with Emscripten. JavaScript (web/glue.js) is only the thin
// bridge to browser APIs the WASM module cannot call itself: microphone,
// audio playback, storage, and the Pronunciada scorer module.
//
// C++ -> JS: window.spontalearn.playAudio(id), .startRecording(),
//            .stopRecording(), .score(id)
// JS -> C++: sp_init(), sp_set_deck(tsv), sp_action(action),
//            sp_on_samples(pcm, n), sp_on_result(json, seconds),
//            sp_set_error(message)

#include <emscripten/emscripten.h>
#include <emscripten/val.h>

#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

#include "json.hpp"

using emscripten::val;
using json = nlohmann::json;

namespace {

// Thresholds from module-pronunciation-check.md, all in one place.
constexpr double kStrictness = 0.5;        // sent to the scorer (see glue.js)
constexpr double kPassThreshold = 0.5;     // word prob at or above = accepted
constexpr double kSilenceCompleteness = 0.15;
constexpr double kShortSeconds = 0.25;

enum class Kind { None, NotHeard, Good, Close };

struct Phrase {
  std::string id;
  std::string en;
  std::string uz;
};

std::vector<Phrase> phrases_;
std::vector<bool> mastered_;
std::string deck_title_ = "Klinikada";
int index_ = 0;
bool recording_ = false;
bool scoring_ = false;
bool scorer_ready_ = false;
bool debug_ = false;
std::string last_raw_;
std::string flash_;

Kind kind_ = Kind::None;
std::string pointer_word_;
std::string pointer_sound_;
bool pointer_omitted_ = false;

std::string esc(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (char c : s) {
    switch (c) {
      case '&': out += "&amp;"; break;
      case '<': out += "&lt;"; break;
      case '>': out += "&gt;"; break;
      case '"': out += "&quot;"; break;
      default: out += c;
    }
  }
  return out;
}

void clear_verdict() {
  kind_ = Kind::None;
  pointer_word_.clear();
  pointer_sound_.clear();
  pointer_omitted_ = false;
}

int mastered_count() {
  int n = 0;
  for (bool m : mastered_) n += m ? 1 : 0;
  return n;
}

// Progress lives on the device (localStorage, reached through glue.js).
void load_progress() {
  mastered_.assign(phrases_.size(), false);
  val sp = val::global("spontalearn");
  if (sp.isUndefined()) return;
  std::string saved = sp.call<std::string>("loadProgress");
  try {
    json ids = json::parse(saved.empty() ? "[]" : saved);
    if (!ids.is_array()) return;
    for (const auto& id : ids) {
      if (!id.is_string()) continue;
      std::string s = id.get<std::string>();
      for (size_t i = 0; i < phrases_.size(); i++)
        if (phrases_[i].id == s) mastered_[i] = true;
    }
  } catch (...) {
  }
}

void save_progress() {
  json ids = json::array();
  for (size_t i = 0; i < phrases_.size(); i++)
    if (mastered_[i]) ids.push_back(phrases_[i].id);
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("saveProgress", ids.dump());
}

void render() {
  std::string html;
  if (phrases_.empty()) {
    html = "<p class=\"status\">" + esc(flash_.empty() ? "Yuklanmoqda…" : flash_) + "</p>";
  } else {
    const Phrase& p = phrases_[index_];
    bool is_mastered = index_ < static_cast<int>(mastered_.size()) && mastered_[index_];
    html += "<header class=\"top\"><span class=\"deck\">" + esc(deck_title_) +
            "</span><span class=\"counter\">" + std::to_string(index_ + 1) + " / " +
            std::to_string(phrases_.size()) + (is_mastered ? " · ✓" : "") + "</span></header>";
    html += "<main class=\"card\"><p class=\"en\">" + esc(p.en) + "</p><p class=\"uz\">" +
            esc(p.uz) + "</p></main>";

    std::string verdict, detail;
    if (!flash_.empty()) {
      verdict = flash_;
    } else if (recording_) {
      verdict = "Gapiring…";
    } else if (scoring_) {
      verdict = "Tekshirilmoqda…";
    } else if (kind_ == Kind::Good) {
      verdict = "Yaxshi!";
    } else if (kind_ == Kind::NotHeard) {
      verdict = "Eshitilmadi — yana bir bor";
    } else if (kind_ == Kind::Close) {
      verdict = "Yana bir bor";
      detail = pointer_word_;
      if (!pointer_sound_.empty()) detail += " · /" + pointer_sound_ + "/";
      if (pointer_omitted_) detail += " — aytilmadi";
    }
    html += "<div class=\"verdict\" aria-live=\"polite\">" + esc(verdict) +
            "</div><div class=\"detail\">" + esc(detail) + "</div>";

    html += "<div class=\"actions\">";
    html += "<button class=\"btn\" data-action=\"play\">Tinglang</button>";
    if (recording_) {
      html += "<button class=\"btn primary\" data-action=\"stop\">Toʼxtatish</button>";
    } else {
      html += "<button class=\"btn primary\" data-action=\"record\"" +
              std::string(scorer_ready_ ? "" : " disabled") + ">Gapiring</button>";
    }
    html += "</div>";

    html += "<nav class=\"nav\">";
    html += "<button class=\"btn ghost\" data-action=\"prev\"" +
            std::string(index_ == 0 ? " disabled" : "") + ">Oldingi</button>";
    html += "<button class=\"btn ghost\" data-action=\"next\"" +
            std::string(index_ + 1 == static_cast<int>(phrases_.size()) ? " disabled" : "") +
            ">Keyingi</button>";
    html += "</nav>";
    html += "<p class=\"progress\">Oʼzlashtirildi: " + std::to_string(mastered_count()) +
            " / " + std::to_string(phrases_.size()) + "</p>";
    if (!scorer_ready_) html += "<p class=\"status\">Tekshiruv tayyorlanmoqda…</p>";

    if (debug_ && !last_raw_.empty()) {
      html += "<details class=\"debug\" open><summary>Debug (calibration)</summary><pre>";
      try {
        json r = json::parse(last_raw_);
        char buf[64];
        std::snprintf(buf, sizeof(buf), "sentence %.3f  completeness %.2f\n",
                      r.value("prob", 0.0), r.value("completeness", 0.0));
        html += esc(buf);
        for (const auto& w : r.value("words", json::array())) {
          std::snprintf(buf, sizeof(buf), "%s %.3f%s\n", w.value("text", "").c_str(),
                        w.value("prob", 0.0), w.value("omitted", false) ? " (omitted)" : "");
          html += esc(buf);
          for (const auto& ph : w.value("phones", json::array())) {
            std::snprintf(buf, sizeof(buf), "   /%s/ %.2f\n", ph.value("ipa", "").c_str(),
                          ph.value("prob", 0.0));
            html += esc(buf);
          }
        }
      } catch (...) {
        html += esc(last_raw_);
      }
      html += "</pre><button class=\"btn ghost\" data-action=\"copy\">Copy JSON</button></details>";
    }
  }
  val document = val::global("document");
  document.call<val>("getElementById", std::string("app")).set("innerHTML", html);
}

void js_call(const char* fn) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>(fn);
}

// The verdict mapping from module-pronunciation-check.md.
void judge(const json& result, double seconds) {
  clear_verdict();
  if (seconds < kShortSeconds) {
    kind_ = Kind::NotHeard;
    return;
  }
  double completeness = result.value("completeness", 0.0);
  if (completeness < kSilenceCompleteness) {
    kind_ = Kind::NotHeard;
    return;
  }
  const json& words = result.contains("words") ? result["words"] : json::array();
  // Pick the lowest-probability word; an omitted word wins the pointer.
  const json* worst = nullptr;
  double worst_prob = 1.0;
  for (const auto& w : words) {
    if (w.value("omitted", false)) {
      pointer_omitted_ = true;
      pointer_word_ = w.value("text", "");
      kind_ = Kind::Close;
      return;
    }
    double prob = w.value("prob", 1.0);
    if (prob < worst_prob) {
      worst_prob = prob;
      worst = &w;
    }
  }
  if (!worst || worst_prob >= kPassThreshold) {
    kind_ = Kind::Good;
    if (index_ < static_cast<int>(mastered_.size()) && !mastered_[index_]) {
      mastered_[index_] = true;
      save_progress();
    }
    return;
  }
  kind_ = Kind::Close;
  pointer_word_ = worst->value("text", "");
  const json& phones = worst->contains("phones") ? (*worst)["phones"] : json::array();
  const json* weakest = nullptr;
  double weakest_prob = 1.0;
  for (const auto& ph : phones) {
    double prob = ph.value("prob", 1.0);
    if (prob < weakest_prob) {
      weakest_prob = prob;
      weakest = &ph;
    }
  }
  if (weakest) pointer_sound_ = weakest->value("ipa", "");
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE void sp_init() { render(); }

EMSCRIPTEN_KEEPALIVE void sp_set_scorer_ready(int threads) {
  (void)threads;
  scorer_ready_ = true;
  render();
}

// Calibration aid: ?debug=1 shows the internal probabilities and lets the
// owner copy the raw result. Never shown to the learner in normal use.
EMSCRIPTEN_KEEPALIVE void sp_set_debug(int on) {
  debug_ = on != 0;
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_deck(const char* tsv) {
  phrases_.clear();
  std::string text = tsv ? tsv : "";
  size_t pos = 0;
  while (pos < text.size()) {
    size_t end = text.find('\n', pos);
    if (end == std::string::npos) end = text.size();
    std::string line = text.substr(pos, end - pos);
    pos = end + 1;
    if (line.empty()) continue;
    size_t t1 = line.find('\t');
    size_t t2 = (t1 == std::string::npos) ? std::string::npos : line.find('\t', t1 + 1);
    if (t1 == std::string::npos || t2 == std::string::npos) continue;
    phrases_.push_back({line.substr(0, t1), line.substr(t1 + 1, t2 - t1 - 1),
                        line.substr(t2 + 1)});
  }
  index_ = 0;
  recording_ = false;
  scoring_ = false;
  flash_.clear();
  last_raw_.clear();
  clear_verdict();
  load_progress();
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_action(const char* action) {
  std::string a = action ? action : "";
  flash_.clear();
  if (phrases_.empty()) { render(); return; }
  if (a == "copy") {
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("copy", last_raw_);
  } else if (a == "play") {
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("playAudio", phrases_[index_].id);
  } else if (a == "record") {
    recording_ = true;
    scoring_ = false;
    last_raw_.clear();
    clear_verdict();
    render();
    js_call("startRecording");
  } else if (a == "stop") {
    recording_ = false;
    render();
    js_call("stopRecording");
  } else if (a == "next") {
    if (index_ + 1 < static_cast<int>(phrases_.size())) {
      index_++;
      recording_ = false;
      scoring_ = false;
      last_raw_.clear();
      clear_verdict();
    }
  } else if (a == "prev") {
    if (index_ > 0) {
      index_--;
      recording_ = false;
      scoring_ = false;
      last_raw_.clear();
      clear_verdict();
    }
  }
  render();
}

// Called by glue.js once the recording is decoded to mono 16 kHz Float32.
// The samples stay on the JS side; ask glue.js to score them for this phrase.
EMSCRIPTEN_KEEPALIVE void sp_on_samples(const float* pcm, int n) {
  (void)pcm;
  if (n <= 0) {
    recording_ = false;
    scoring_ = false;
    kind_ = Kind::NotHeard;
    render();
    return;
  }
  recording_ = false;
  scoring_ = true;
  clear_verdict();
  render();
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("score", phrases_[index_].id);
}

// Called by glue.js with Pronunciada's result JSON for the current phrase.
EMSCRIPTEN_KEEPALIVE void sp_on_result(const char* result_json, double seconds) {
  scoring_ = false;
  last_raw_ = result_json ? result_json : "";
  try {
    json result = json::parse(result_json ? result_json : "{}");
    if (result.contains("error")) {
      flash_ = "Tekshirib boʼlmadi — yana bir bor";
    } else {
      judge(result, seconds);
    }
  } catch (...) {
    flash_ = "Tekshirib boʼlmadi — yana bir bor";
  }
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_error(const char* message) {
  flash_ = message ? message : "";
  recording_ = false;
  scoring_ = false;
  render();
}

}  // extern "C"
