// Spontalearn app shell (card 47).
//
// State, screen logic and rendering live here, compiled to WebAssembly with
// Emscripten. JavaScript (web/glue.js) is only the thin bridge to browser APIs
// the WASM module cannot call itself: microphone, audio playback, storage.
//
// C++ -> JS: window.spontalearn.playAudio(id), .startRecording(), .stopRecording()
// JS -> C++: sp_set_deck(tsv), sp_action(action), sp_on_samples(pcm, n)

#include <emscripten/emscripten.h>
#include <emscripten/val.h>

#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

using emscripten::val;

namespace {

struct Phrase {
  std::string id;
  std::string en;
  std::string uz;
};

std::vector<Phrase> phrases_;
std::string deck_title_ = "Klinikada";
int index_ = 0;
bool recording_ = false;
float last_seconds_ = 0.0f;
bool heard_ = false;
std::string flash_;   // transient status line, e.g. an error from the mic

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

void render() {
  std::string html;
  if (phrases_.empty()) {
    html = "<p class=\"status\">" + esc(flash_.empty() ? "Yuklanmoqda…" : flash_) + "</p>";
  } else {
    const Phrase& p = phrases_[index_];
    html += "<header class=\"top\"><span class=\"deck\">" + esc(deck_title_) +
            "</span><span class=\"counter\">" + std::to_string(index_ + 1) + " / " +
            std::to_string(phrases_.size()) + "</span></header>";
    html += "<main class=\"card\"><p class=\"en\">" + esc(p.en) + "</p><p class=\"uz\">" +
            esc(p.uz) + "</p></main>";

    html += "<div class=\"verdict\" aria-live=\"polite\">";
    if (!flash_.empty()) {
      html += esc(flash_);
    } else if (recording_) {
      html += "Gapiring…";
    } else if (heard_) {
      char buf[32];
      std::snprintf(buf, sizeof(buf), "Eshitildi (%.1f s)", last_seconds_);
      html += buf;
    }
    html += "</div>";

    html += "<div class=\"actions\">";
    html += "<button class=\"btn\" data-action=\"play\">Tinglang</button>";
    if (recording_) {
      html += "<button class=\"btn primary\" data-action=\"stop\">Toʼxtatish</button>";
    } else {
      html += "<button class=\"btn primary\" data-action=\"record\">Gapiring</button>";
    }
    html += "</div>";

    html += "<nav class=\"nav\">";
    html += "<button class=\"btn ghost\" data-action=\"prev\"" +
            std::string(index_ == 0 ? " disabled" : "") + ">Oldingi</button>";
    html += "<button class=\"btn ghost\" data-action=\"next\"" +
            std::string(index_ + 1 == static_cast<int>(phrases_.size()) ? " disabled" : "") +
            ">Keyingi</button>";
    html += "</nav>";
  }
  val document = val::global("document");
  document.call<val>("getElementById", std::string("app")).set("innerHTML", html);
}

void js_call(const char* fn) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>(fn);
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE void sp_init() { render(); }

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
  heard_ = false;
  recording_ = false;
  flash_.clear();
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_action(const char* action) {
  std::string a = action ? action : "";
  flash_.clear();
  if (phrases_.empty()) { render(); return; }
  if (a == "play") {
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("playAudio", phrases_[index_].id);
  } else if (a == "record") {
    recording_ = true;
    heard_ = false;
    render();
    js_call("startRecording");
  } else if (a == "stop") {
    recording_ = false;
    render();
    js_call("stopRecording");
  } else if (a == "next") {
    if (index_ + 1 < static_cast<int>(phrases_.size())) {
      index_++;
      heard_ = false;
      recording_ = false;
    }
  } else if (a == "prev") {
    if (index_ > 0) {
      index_--;
      heard_ = false;
      recording_ = false;
    }
  }
  render();
}

// Called by glue.js with decoded mono 16 kHz Float32 samples in WASM memory.
// Card 48 replaces the placeholder with the local pronunciation check.
EMSCRIPTEN_KEEPALIVE void sp_on_samples(const float* pcm, int n) {
  recording_ = false;
  heard_ = true;
  last_seconds_ = n > 0 ? static_cast<float>(n) / 16000.0f : 0.0f;
  (void)pcm;
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_error(const char* message) {
  flash_ = message ? message : "";
  recording_ = false;
  render();
}

}  // extern "C"
