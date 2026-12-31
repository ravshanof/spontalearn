// Spontalearn app logic: learning flow + motivation (cards 47-54).
//
// State, screens, the verdict mapping, spaced repetition, levels, streak and
// rendering live here, compiled to WebAssembly with Emscripten. JavaScript
// (web/glue.js) is only the thin bridge: microphone, audio playback, storage,
// today's local day, vibration, and the Pronunciada scorer worker.
//
// C++ -> JS: window.spontalearn.playAudio(id), startRecording(), stopRecording(),
//            score(id), today(), vibrate(kind), loadProgress(), saveProgress(json),
//            copy(text)
// JS -> C++: sp_init(), sp_set_deck(tsv), sp_action(action),
//            sp_on_samples(pcm, n), sp_on_result(json, seconds),
//            sp_set_error(message), sp_set_scorer_ready(threads), sp_set_debug(on)

#include <emscripten/emscripten.h>
#include <emscripten/val.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <string>
#include <utility>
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

// Session and spacing from module-learning-flow.md.
constexpr int kSessionNormal = 5;
constexpr int kQuizStrongCorrect = 4;   // out of up to 6 listening items -> skip the beginner deck
constexpr int kQuizStopMisses = 2;
constexpr int kUnlockMastered = 3;
constexpr int kIntervals[4] = {1, 3, 7, 14};   // days after stage 1..4
constexpr int kMaxStage = 4;

enum class Kind { None, NotHeard, Good, Close };
enum class Screen { Welcome, Quiz, Setup, Roadmap, Home, Card, Summary, Profile };

struct Phrase {
  std::string id;
  std::string en;
  std::string uz;
  int level = 1;
  std::string deck;
  int kind = 0;          // 0 = say (scored), 1 = listen (pick the word you heard)
  std::string pair;      // "ship|sheep" for listening items
  int warm = 0;          // 1 = in the calibrated easiest set (day 1)
};

struct Deck {
  std::string id;
  std::string title;
  std::vector<int> phrases;   // indices into phrases_
};

struct Prog {
  int stage = 0;   // 0 new .. 4 mastered long-term
  int due = 0;     // local day number when next due
  int closes = 0;  // consecutive close verdicts (2 => hint drop)
};

std::vector<Phrase> phrases_;
std::vector<Deck> decks_;
std::vector<Prog> prog_;
int deck_idx_ = 0;
std::vector<int> levels_;      // per-deck difficulty level (1..3)

// Saved state.
int deck_level_ = 1;           // = levels_[deck_idx_]
int streak_ = 0;
int best_streak_ = 0;
int last_day_ = -1;
std::string name_;
int total_sessions_ = 0;
int total_good_ = 0;
int total_closes_ = 0;
bool welcomed_ = false;
bool hint_done_ = false;
bool muted_ = false;
bool confirm_reset_ = false;   // Profile: "Progressni tozalash" waits for a yes
bool audio_ok_ = false;        // a real sound probe played through the audio engine
std::string audio_error_;      // last visible audio failure on the roadmap probe
// Loading game: Bulbulcha hosts the download with a quote rotation.
std::vector<int> quote_order_; // indices of the quotes, no repeats until all shown
int quote_pos_ = 0;
int quote_last_ = -1;          // last shown quote index (so a reshuffle never repeats it)
double loading_started_ = -1;
double progress_changed_ = -1;
double last_tap_ = -1;
std::string last_progress_seen_;
std::string intensity_ = "normal";   // light (3) / normal (5) / intense (8) cards per session
std::string placement_ = "beginner"; // placement quiz result: beginner / goal
std::vector<int> quiz_items_;        // listening phrases used by the placement quiz
int quiz_i_ = 0;
int quiz_correct_ = 0;
int quiz_misses_ = 0;
std::string when_;        // implementation intention key: baby / morning / evening
std::string goal_;        // latest deck she chose as what she wants to say first
std::vector<std::string> goals_;   // every goal deck ever chosen (never re-locks)
std::vector<int> session_learned_;   // phrases she said well in this session
std::string version_;      // build cache name, shown on Profile
int combo_ = 0;            // consecutive Good verdicts in the current session   // first-time "Tinglang, keyin takrorlang" hint, gone after first Good
bool resumed_ = false;   // an unfinished session was restored from saved state

// Session.
Screen screen_ = Screen::Home;
std::vector<int> queue_;
int qpos_ = 0;
std::vector<bool> retried_;   // phrase already requeued once this session
int session_good_ = 0;
int session_cards_ = 0;
bool practice_ = false;   // free practice ("Yana mashq qilish"): no SRS/streak changes
bool auto_armed_ = false; // Good verdict: waiting for the auto-advance timer

// Card / check state.
bool recording_ = false;
bool scoring_ = false;
bool scorer_ready_ = false;
std::string scorer_progress_;
std::string scorer_error_;
bool revealed_ = false;   // recall card: English shown after verdict
bool debug_ = false;
std::string last_raw_;
std::string flash_;

Kind kind_ = Kind::None;
std::string pointer_word_;
std::string pointer_sound_;
bool pointer_omitted_ = false;

const char* kind_name(Kind k) {
  switch (k) {
    case Kind::Good: return "good";
    case Kind::Close: return "close";
    case Kind::NotHeard: return "notheard";
    default: return "none";
  }
}

Kind kind_from_name(const std::string& s) {
  if (s == "good") return Kind::Good;
  if (s == "close") return Kind::Close;
  if (s == "notheard") return Kind::NotHeard;
  return Kind::None;
}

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

int js_today() {
  val sp = val::global("spontalearn");
  if (sp.isUndefined()) return 0;
  return sp.call<int>("today");
}

void js_call(const char* fn) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>(fn);
}

void js_vibrate(int kind) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("vibrate", kind);
}

void js_sfx(const char* name) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("playSfx", std::string(name));
}

std::string word_slug(const std::string& w);

void js_play_audio(const std::string& id, bool slow) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("playAudio", id, slow);
}

void js_play_word(const std::string& slug) {
  val sp = val::global("spontalearn");
  if (!sp.isUndefined() && !slug.empty()) sp.call<void>("playWord", slug);
}

std::vector<std::string> split_pair(const std::string& pair) {
  std::vector<std::string> out;
  size_t start = 0;
  while (start <= pair.size()) {
    size_t bar = pair.find('|', start);
    if (bar == std::string::npos) { if (start < pair.size()) out.push_back(pair.substr(start)); break; }
    out.push_back(pair.substr(start, bar - start));
    start = bar + 1;
  }
  return out;
}

int session_size() {
  if (intensity_ == "light") return 3;
  if (intensity_ == "intense") return 8;
  return kSessionNormal;
}

std::string intensity_label(const std::string& key) {
  if (key == "light") return "Yengil: 3 karta";
  if (key == "intense") return "Jadal: 8 karta";
  return "Odatiy: 5 karta";
}

std::string intensity_plain(const std::string& key) {
  if (key == "light") return "Yengil (kuniga 1–3 karta)";
  if (key == "intense") return "Jadal (8 karta)";
  return "Odatiy (5 karta)";
}

const char* deck_cando(const std::string& id) {
  if (id == "start") return "Salomlashish va oddiy soʼzlar: Hi, Please, Thank you";
  if (id == "clinic") return "Shifokorga aytish: “My baby has a fever.”";
  if (id == "pharmacy") return "Dorixonada dori soʼrash va savol berish";
  if (id == "shop") return "Doʼkonda narx, toʼlov va paket";
  if (id == "school") return "Maktabda birinchi kun va oʼqituvçi bilan";
  if (id == "playground") return "Maydonçada oʼyin, navbat va ehtiyot";
  if (id == "transport") return "Transportda bekat, çipta va yoʼl soʼrash";
  if (id == "neighbours") return "Qoʼşnilar bilan tanishish va yordam soʼrash";
  return "";
}

std::string when_label(const std::string& key) {
  if (key == "baby") return "Bolam uxlaganda";
  if (key == "morning") return "Ertalab";
  if (key == "evening") return "Kechqurun";
  return key;
}

std::string deck_title_by_id(const std::string& id) {
  for (const auto& d : decks_) if (d.id == id) return d.title;
  return id;
}

// Honest praise: escalates with a real combo of consecutive Good verdicts.
std::string praise() {
  if (combo_ >= 4) return "Ajoyib!";
  if (combo_ >= 2) return "Zoʼr!";
  return "Yaxshi!";
}

// Mascot "Bulbul": one character, five moods.
std::string mascot_svg(const std::string& mood) {
  std::string h = "<div class=\"mascot mood-" + mood + "\" aria-hidden=\"true\">";
  h += "<svg viewBox=\"0 0 96 96\" width=\"64\" height=\"64\" class=\"mascot-svg\">";
  h += "<circle class=\"body\" cx=\"48\" cy=\"54\" r=\"34\"/>";
  h += "<path class=\"tuft\" d=\"M40 22 Q44 12 50 20 Q54 12 60 22\"/>";
  h += "<circle class=\"eye e1\" cx=\"36\" cy=\"48\" r=\"5.5\"/>";
  h += "<circle class=\"eye e2\" cx=\"60\" cy=\"48\" r=\"5.5\"/>";
  h += "<path class=\"beak\" d=\"M43 58 Q48 66 53 58 Z\"/>";
  h += "<circle class=\"cheek c1\" cx=\"28\" cy=\"60\" r=\"5\"/>";
  h += "<circle class=\"cheek c2\" cx=\"68\" cy=\"60\" r=\"5\"/>";
  h += "</svg></div>";
  return h;
}

// ---------- loading game (one host for every wait state) ----------
const std::vector<std::string>& bulbul_quotes() {
  static const std::vector<std::string> q = {
      "Salom! Men Bulbulçaman. Darslaringiz tayyorlanmoqda — bir daqiqa sabr.",
      "Har kuni bir daqiqa — bir oyda şunça koʼp ibora!",
      "Xato qiliş — oʼrganişning bir qismi. Qoʼrqmang.",
      "Bolam uxlayaptimi? Unda bir karta — boʼldi!",
      "Eşitiş — gapirişning yarmi. Avval quloq, keyin til.",
      "Siz bugun ertagidan bir qadam oldinda turibsiz.",
      "Şoşilmang. Har bir soʼz oʼz joyiga tuşadi.",
      "Kiçik qadamlar — katta yoʼl. Davom etamiz!",
      "«Eşitmadim» — bu xato emas, yana bir imkoniyat.",
      "Bulbulça sizga işonadi: bugun ham bitta karta!",
      "Yaxşi eşitgan soʼz — tez aytilgan soʼz.",
      "Darslaringiz deyarli tayyor. Çuqur nafas oling — boşlaymiz!",
      "Har bir ozʼgariş — jimgina. Siz baribir ozʼgaryapsiz.",
  };
  return q;
}

unsigned quote_rng_state = 0x5eed1234u;
unsigned quote_rand() {
  quote_rng_state ^= quote_rng_state << 13;
  quote_rng_state ^= quote_rng_state >> 17;
  quote_rng_state ^= quote_rng_state << 5;
  return quote_rng_state;
}

void refill_quote_order() {
  size_t n = bulbul_quotes().size();
  quote_order_.resize(n);
  for (size_t i = 0; i < n; i++) quote_order_[i] = static_cast<int>(i);
  for (size_t i = n; i > 1; i--) {
    size_t j = quote_rand() % i;
    std::swap(quote_order_[i - 1], quote_order_[j]);
  }
  // never repeat the quote that was just shown when starting a new round
  if (n > 1 && quote_order_[0] == quote_last_) std::swap(quote_order_[0], quote_order_[1]);
  quote_pos_ = 0;
}

const std::string& current_quote() {
  if (quote_order_.empty()) refill_quote_order();
  if (quote_pos_ < 0 || quote_pos_ >= static_cast<int>(quote_order_.size())) quote_pos_ = 0;
  return bulbul_quotes()[quote_order_[quote_pos_]];
}

void advance_quote() {
  if (quote_order_.empty()) { refill_quote_order(); }
  else {
    quote_pos_++;
    if (quote_pos_ >= static_cast<int>(quote_order_.size())) refill_quote_order();
  }
  quote_last_ = quote_order_[quote_pos_];
}

bool loading_active() { return !scorer_ready_; }

void note_progress(double now) {
  if (loading_started_ < 0) loading_started_ = now;
  if (scorer_progress_ != last_progress_seen_) {
    last_progress_seen_ = scorer_progress_;
    progress_changed_ = now;
  }
  if (progress_changed_ < 0) progress_changed_ = loading_started_;
}

bool loading_frozen(double now) {
  if (loading_started_ < 0) return false;
  return now - std::max(loading_started_, progress_changed_) > 4000.0;
}

std::string loading_mood(double now) {
  if (now - last_tap_ < 1000.0) return "cheer";
  return loading_frozen(now) ? "sleepy" : "idle";
}

std::string loading_status_line(double now) {
  if (loading_frozen(now))
    return "Bulbulça şu yerda. Darslar sekin yuklanmoqda — biroz kuting, şoşilmang.";
  std::string line = "Darslaringiz yuklanmoqda…";
  if (!scorer_progress_.empty()) line += " " + scorer_progress_;
  return line;
}

// Shared markup: tappable Bulbulcha + a quote, plus the REAL progress only
// (a bar appears only when the engine reported an actual percent).
void loading_game_html(std::string& html, bool compact) {
  double now = emscripten_get_now();
  note_progress(now);
  html += "<div class=\"loading-game" + std::string(compact ? " compact" : "") + "\">";
  html += "<button class=\"bulbul-btn\" data-action=\"bulbul\" aria-label=\"Bulbulcha\">" +
          mascot_svg(loading_mood(now)) + "</button>";
  html += "<p class=\"quote\">" + esc(current_quote()) + "</p>";
  html += "</div>";
  if (!scorer_progress_.empty())
    html += "<div class=\"bar\" aria-hidden=\"true\"><i style=\"width:" + esc(scorer_progress_) + "\"></i></div>";
  html += "<p class=\"status" + std::string(loading_frozen(now) ? " waiting" : "") + "\">" +
          esc(loading_status_line(now)) + "</p>";
}

void update_welcome_loading_dom() {
  // Welcome has a name input, so the tick updates only the quote + mascot
  // instead of re-rendering the section (which would replace the input).
  double now = emscripten_get_now();
  val document = val::global("document");
  val q = document.call<val>("querySelector", std::string(".loading-game .quote"));
  if (!q.isNull() && !q.isUndefined()) {
    q.set("textContent", current_quote());
    val m = document.call<val>("querySelector", std::string(".loading-game .mascot"));
    if (!m.isNull() && !m.isUndefined()) m.set("className", std::string("mascot mood-") + loading_mood(now));
  }
}

void clear_verdict() {
  kind_ = Kind::None;
  pointer_word_.clear();
  pointer_sound_.clear();
  pointer_omitted_ = false;
}

const std::vector<int>& cur() { return decks_[deck_idx_].phrases; }
const std::string& deck_title() { return decks_[deck_idx_].title; }

int max_level() {
  int m = 1;
  for (int i : cur()) m = std::max(m, phrases_[i].level);
  return m;
}

int mastered_total() {
  int n = 0;
  for (int i : cur()) n += (prog_[i].stage >= 2) ? 1 : 0;
  return n;
}

int mastered_in_deck(int d) {
  int n = 0;
  for (int i : decks_[d].phrases) n += (prog_[i].stage >= 2) ? 1 : 0;
  return n;
}

int mastered_all() {
  int n = 0;
  for (const auto& p : prog_) n += (p.stage >= 2) ? 1 : 0;
  return n;
}

int stars_total() {
  int n = 0;
  for (int i : cur()) n += prog_[i].stage >= 3 ? 3 : (prog_[i].stage <= 0 ? 0 : prog_[i].stage);
  return n;
}

std::string display_name() {
  return name_.empty() ? "Oʻquvchi" : name_;
}

int mastered_at_level(int level) {
  int n = 0;
  for (int i : cur())
    if (phrases_[i].level == level && prog_[i].stage >= 2) n++;
  return n;
}

int due_count(int today) {
  int n = 0;
  for (int i : cur())
    if (prog_[i].stage >= 1 && prog_[i].due <= today) n++;
  return n;
}

int new_count() {
  int n = 0;
  for (int i : cur())
    if (prog_[i].stage == 0 && phrases_[i].level <= deck_level_) n++;
  return n;
}

bool deck_unlocked(int d) {
  if (d == 0) return true;                                   // "Birinchi qadam" is always open
  for (const auto& g : goals_) if (decks_[d].id == g) return true;   // a deck she chose as her goal
  return mastered_in_deck(d - 1) >= kUnlockMastered;
}

void sync_level_from_current() { deck_level_ = levels_[deck_idx_]; }

void set_current_deck(int d) {
  if (d < 0 || d >= static_cast<int>(decks_.size())) return;
  deck_idx_ = d;
  deck_level_ = levels_[deck_idx_];
}

void load_state() {
  prog_.assign(phrases_.size(), Prog{});
  levels_.assign(decks_.size(), 1);
  deck_idx_ = 0;
  deck_level_ = 1;
  streak_ = 0;
  best_streak_ = 0;
  last_day_ = -1;
  name_.clear();
  total_sessions_ = 0;
  total_good_ = 0;
  total_closes_ = 0;
  welcomed_ = false;
  hint_done_ = false;
  muted_ = false;
  intensity_ = "normal";
  placement_ = "beginner";
  quiz_items_.clear();
  quiz_i_ = quiz_correct_ = quiz_misses_ = 0;
  when_.clear();
  goal_.clear();
  goals_.clear();
  session_learned_.clear();
  combo_ = 0;
  resumed_ = false;
  val sp = val::global("spontalearn");
  if (sp.isUndefined()) return;
  std::string saved = sp.call<std::string>("loadProgress");
  if (saved.empty()) return;
  try {
    json j = json::parse(saved);
    if (j.is_array()) {   // old format: array of mastered ids
      if (j.empty()) return;   // fresh install: no saved progress yet
      welcomed_ = true;        // existing progress means they already started
      for (const auto& id : j) {
        if (!id.is_string()) continue;
        for (size_t i = 0; i < phrases_.size(); i++)
          if (phrases_[i].id == id.get<std::string>()) {
            prog_[i].stage = 1;
            prog_[i].due = js_today();
          }
      }
      return;
    }
    if (!j.is_object()) return;
    if (j.contains("levels") && j["levels"].is_object()) {
      for (const auto& [id, v] : j["levels"].items()) {
        if (!v.is_number_integer()) continue;
        for (size_t d = 0; d < decks_.size(); d++)
          if (decks_[d].id == id) levels_[d] = std::max(1, std::min(3, v.get<int>()));
      }
    }
    deck_level_ = j.value("level", 1);
    if (j.contains("levels") && j["levels"].is_object() && j["levels"].contains(decks_[deck_idx_].id)) {
      deck_level_ = levels_[deck_idx_];
    } else {
      levels_[0] = std::max(1, std::min(3, deck_level_));   // legacy single-deck level
    }
    streak_ = j.value("streak", 0);
    best_streak_ = j.value("best", 0);
    last_day_ = j.value("last_day", -1);
    welcomed_ = j.value("welcomed", true);
    hint_done_ = j.value("hint_done", false);
    muted_ = j.value("muted", false);
    name_ = j.value("name", "");
    total_sessions_ = j.value("sessions", 0);
    total_good_ = j.value("good_total", 0);
    total_closes_ = j.value("close_total", 0);
    when_ = j.value("when", "");
    {
      std::string in = j.value("intensity", "normal");
      if (in == "light" || in == "normal" || in == "intense") intensity_ = in;
      std::string pl = j.value("placement", "beginner");
      if (pl == "beginner" || pl == "goal") placement_ = pl;
    }
    goal_ = j.value("goal", "");
    if (j.contains("goals") && j["goals"].is_array()) {
      for (const auto& g : j["goals"])
        if (g.is_string()) goals_.push_back(g.get<std::string>());
    }
    if (!goal_.empty() && std::find(goals_.begin(), goals_.end(), goal_) == goals_.end())
      goals_.push_back(goal_);
    if (j.contains("phrases") && j["phrases"].is_object()) {
      for (const auto& [id, v] : j["phrases"].items()) {
        if (!v.is_object()) continue;
        for (size_t i = 0; i < phrases_.size(); i++)
          if (phrases_[i].id == id) {
            prog_[i].stage = v.value("stage", 0);
            prog_[i].due = v.value("due", 0);
            prog_[i].closes = v.value("closes", 0);
          }
      }
    }
    // Deck choice comes after phrase progress is loaded: whether a deck is
    // unlocked depends on mastered counts in the previous deck.
    if (j.contains("deck") && j["deck"].is_string()) {
      std::string want = j["deck"].get<std::string>();
      for (size_t d = 0; d < decks_.size(); d++)
        if (decks_[d].id == want && deck_unlocked(static_cast<int>(d))) deck_idx_ = static_cast<int>(d);
    }
    deck_level_ = levels_[deck_idx_];
    // Restore an interrupted session: same card, same queue, same revealed
    // verdict. The verdict is NOT applied again — only the saved state is shown.
    if (j.contains("session") && j["session"].is_object()) {
      const json& sj = j["session"];
      std::vector<int> q;
      if (sj.contains("queue") && sj["queue"].is_array()) {
        for (const auto& id : sj["queue"]) {
          if (!id.is_string()) continue;
          for (size_t i = 0; i < phrases_.size(); i++)
            if (phrases_[i].id == id.get<std::string>()) { q.push_back(static_cast<int>(i)); break; }
        }
      }
      int pos = sj.value("pos", 0);
      if (!q.empty() && pos >= 0 && pos < static_cast<int>(q.size()) &&
          sj.value("queue_count", 0) == static_cast<int>(sj.value("queue", json::array()).size())) {
        queue_ = q;
        qpos_ = pos;
        retried_.assign(phrases_.size(), false);
        if (sj.contains("retried") && sj["retried"].is_array()) {
          for (const auto& id : sj["retried"]) {
            if (!id.is_string()) continue;
            for (size_t i = 0; i < phrases_.size(); i++)
              if (phrases_[i].id == id.get<std::string>()) retried_[i] = true;
          }
        }
        revealed_ = sj.value("revealed", false);
        kind_ = kind_from_name(sj.value("kind", "none"));
        pointer_word_.clear();
        pointer_sound_.clear();
        pointer_omitted_ = false;
        if (sj.contains("pointer") && sj["pointer"].is_object()) {
          pointer_word_ = sj["pointer"].value("word", "");
          pointer_sound_ = sj["pointer"].value("sound", "");
          pointer_omitted_ = sj["pointer"].value("omitted", false);
        }
        session_good_ = sj.value("good", 0);
        practice_ = sj.value("practice", false);
        recording_ = false;
        scoring_ = false;
        auto_armed_ = false;
        flash_.clear();
        last_raw_.clear();
        resumed_ = true;
      }
    }
  } catch (...) {
  }
  levels_[deck_idx_] = std::max(1, std::min(3, deck_level_));
  deck_level_ = levels_[deck_idx_];
}

void save_state() {
  json j;
  j["v"] = 3;
  levels_[deck_idx_] = deck_level_;
  j["level"] = deck_level_;
  j["deck"] = decks_[deck_idx_].id;
  json lv = json::object();
  for (size_t d = 0; d < decks_.size(); d++) lv[decks_[d].id] = levels_[d];
  j["levels"] = lv;
  j["streak"] = streak_;
  j["best"] = best_streak_;
  j["last_day"] = last_day_;
  j["name"] = name_;
  j["welcomed"] = welcomed_;
  j["hint_done"] = hint_done_;
  j["muted"] = muted_;
  j["sessions"] = total_sessions_;
  j["good_total"] = total_good_;
  j["close_total"] = total_closes_;
  j["when"] = when_;
  j["intensity"] = intensity_;
  j["placement"] = placement_;
  j["goal"] = goal_;
  j["goals"] = goals_;
  json ps = json::object();
  for (size_t i = 0; i < phrases_.size(); i++)
    ps[phrases_[i].id] = {{"stage", prog_[i].stage}, {"due", prog_[i].due}, {"closes", prog_[i].closes}};
  j["phrases"] = ps;
  if (screen_ == Screen::Card && !queue_.empty() && qpos_ >= 0 &&
      qpos_ < static_cast<int>(queue_.size())) {
    json sj;
    json q = json::array();
    for (int i : queue_) q.push_back(phrases_[i].id);
    sj["queue"] = q;
    sj["queue_count"] = static_cast<int>(queue_.size());
    sj["pos"] = qpos_;
    json r = json::array();
    for (size_t i = 0; i < retried_.size() && i < phrases_.size(); i++)
      if (retried_[i]) r.push_back(phrases_[i].id);
    sj["retried"] = r;
    sj["revealed"] = revealed_;
    sj["kind"] = kind_name(kind_);
    sj["pointer"] = {{"word", pointer_word_}, {"sound", pointer_sound_}, {"omitted", pointer_omitted_}};
    sj["good"] = session_good_;
    sj["practice"] = practice_;
    j["session"] = sj;
  }
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("saveProgress", j.dump());
}

void maybe_level_up() {
  int mx = max_level();
  while (deck_level_ < mx && mastered_at_level(deck_level_) >= kUnlockMastered)
    deck_level_++;
  if (deck_idx_ < static_cast<int>(levels_.size())) levels_[deck_idx_] = deck_level_;
}

bool is_recall(int i) {
  return prog_[i].stage >= 1 && prog_[i].closes < 2;   // 2 closes => hint drop
}

void reset_card_ui() {
  clear_verdict();
  last_raw_.clear();
  recording_ = false;
  scoring_ = false;
  revealed_ = false;
}

void build_session() {
  int today = js_today();
  practice_ = false;
  queue_.clear();
  std::vector<int> due;
  for (int i : cur())
    if (prog_[i].stage >= 1 && prog_[i].due <= today) due.push_back(i);
  const int cap = session_size();
  for (int i : due) {
    if (static_cast<int>(queue_.size()) >= cap) break;
    queue_.push_back(i);
  }
  if (deck_idx_ == 0) {
    // Beginner deck: the calibrated easiest (warm) items come first, so the very
    // first session of a fresh learner is all warm, starting with a listening card.
    for (int pass = 1; pass >= 0; pass--)
      for (int i : cur()) {
        if (static_cast<int>(queue_.size()) >= cap) break;
        if (prog_[i].stage == 0 && phrases_[i].level <= deck_level_ && phrases_[i].warm == pass)
          queue_.push_back(i);
      }
  } else {
    for (int i : cur()) {
      if (static_cast<int>(queue_.size()) >= cap) break;
      if (prog_[i].stage == 0 && phrases_[i].level <= deck_level_) queue_.push_back(i);
    }
  }
  retried_.assign(phrases_.size(), false);
  qpos_ = 0;
  session_good_ = 0;
  session_cards_ = 0;
  session_learned_.clear();
  combo_ = 0;
  reset_card_ui();
}

void build_practice() {
  practice_ = true;
  queue_.clear();
  std::vector<int> pool;
  for (int i : cur()) {
    if (phrases_[i].level <= deck_level_) pool.push_back(i);
  }
  // Earliest due first (and new ones last), so practice follows the plan.
  std::sort(pool.begin(), pool.end(), [](int a, int b) {
    return prog_[a].due < prog_[b].due;
  });
  const int cap = session_size();
  for (int i : pool) {
    if (static_cast<int>(queue_.size()) >= cap) break;
    queue_.push_back(i);
  }
  retried_.assign(phrases_.size(), false);
  qpos_ = 0;
  session_good_ = 0;
  session_cards_ = 0;
  session_learned_.clear();
  combo_ = 0;
  reset_card_ui();
}

int next_due_day() {
  int best = -1;
  int today = js_today();
  for (int i : cur()) {
    if (prog_[i].stage >= 1 && prog_[i].due > today) {
      if (best < 0 || prog_[i].due < best) best = prog_[i].due;
    }
  }
  return best;
}

const char* stars_html(int stage) {
  int n = stage <= 0 ? 0 : (stage >= 3 ? 3 : stage);
  static const char* kStars[4] = {
      "<span class=\"star\">☆</span><span class=\"star\">☆</span><span class=\"star\">☆</span>",
      "<span class=\"star on\">★</span><span class=\"star\">☆</span><span class=\"star\">☆</span>",
      "<span class=\"star on\">★</span><span class=\"star on\">★</span><span class=\"star\">☆</span>",
      "<span class=\"star on\">★</span><span class=\"star on\">★</span><span class=\"star on\">★</span>"};
  return kStars[n];
}

void render();
void complete_session();

void maybe_autoplay_current() {
  if (screen_ != Screen::Card) return;
  int i = queue_[qpos_];
  if (phrases_[i].kind == 1) {          // listening card: play the target word
    js_play_word(word_slug(phrases_[i].en));
    return;
  }
  if (is_recall(i)) return;             // recall cards hide the English on purpose
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("autoplayAudio", phrases_[i].id);
}

void go_next() {
  auto_armed_ = false;
  if (screen_ != Screen::Card) return;
  qpos_++;
  if (qpos_ >= static_cast<int>(queue_.size())) {
    complete_session();
    render();
    return;
  }
  reset_card_ui();
  save_state();
  maybe_autoplay_current();
  render();
}

void render_welcome(std::string& html) {
  html += "<section class=\"welcome\">";
  html += mascot_svg("idle");
  html += "<h1>Spontalearn</h1>";
  html += "<p>Salom! Men Bulbulman. Har kuni bir daqiqa: 5 ta karta. Avval eshitamiz, "
          "keyin gapirasiz — shoshilmaymiz.</p>";
  html += "<p class=\"small\">Avval 6 ta qisqa savol — qaysi soʼzni eşitganingizni tanlaysiz. "
          "Bu sizga mos darslarni tanlaydi.</p>";
  html += "<p class=\"small\">Keyin gapirganingizda mikrofon ruxsatini soʻraymiz — "
          "„Ruxsat berish“ni bosing.</p>";
  html += "<label class=\"namerow\">Ismingiz <input class=\"nameinput\" data-field=\"name\" "
          "maxlength=\"20\" value=\"" + esc(name_) + "\" autocomplete=\"off\" "
          "placeholder=\"Oʻquvchi\"></label>";
  html += "<button class=\"btn primary big\" data-action=\"welcome_done\">Tanishuvni boshlash</button>";
  if (loading_active()) loading_game_html(html, true);
  html += "<p class=\"small\">Darslaringiz shu paytda yuklanadi — siz esa savollarga javob berasiz.</p>";
  html += "</section>";
}

// ---------- onboarding: placement quiz, setup, roadmap ----------
void start_quiz() {
  quiz_items_.clear();
  if (!decks_.empty())
    for (int i : decks_[0].phrases)
      if (phrases_[i].kind == 1) quiz_items_.push_back(i);
  quiz_i_ = 0;
  quiz_correct_ = 0;
  quiz_misses_ = 0;
  screen_ = Screen::Quiz;
  render();
  if (quiz_i_ < static_cast<int>(quiz_items_.size()))
    js_play_word(word_slug(phrases_[quiz_items_[quiz_i_]].en));
}

void render_quiz(std::string& html) {
  const int total = static_cast<int>(quiz_items_.size());
  int idx = quiz_i_ < total ? quiz_items_[quiz_i_] : quiz_items_.back();
  const Phrase& p = phrases_[idx];
  std::vector<std::string> pair = split_pair(p.pair);
  std::string w1 = pair.size() > 0 ? pair[0] : p.en;
  std::string w2 = pair.size() > 1 ? pair[1] : "";
  html += "<header class=\"top\"><span class=\"deck\">Tanishuv</span>";
  html += "<span class=\"dots\" aria-hidden=\"true\">";
  for (int k = 0; k < total; k++)
    html += std::string("<i class=\"dot") + (k < quiz_i_ ? " done" : (k == quiz_i_ ? " now" : "")) + "\"></i>";
  html += "</span></header>";
  html += "<section class=\"quiz-wrap\">";
  html += "<p class=\"small\">Sizga mos darajani tanlash uchun: qaysi soʼzni eşitdingiz?</p>";
  html += "<main class=\"card listen quiz\" data-id=\"" + esc(p.id) + "\">";
  html += "<div class=\"choices\">";
  for (const std::string& w : {w1, w2}) {
    if (w.empty()) continue;
    html += "<button class=\"choice\" data-action=\"choose:" + esc(word_slug(w)) + "\">" + esc(w) + "</button>";
  }
  html += "</div></main>";
  if (!flash_.empty()) html += "<div class=\"verdict\" aria-live=\"polite\">" + esc(flash_) + "</div>";
  html += mascot_svg("idle");
  html += "<div class=\"actions\"><button class=\"btn primary\" data-action=\"quiz_play\">Tinglang</button></div>";
  html += "<p class=\"small\">Yozish kerak emas — faqat eshitgan soʼzingizni bosing.</p>";
  html += "</section>";
}

void render_setup(std::string& html) {
  html += "<header class=\"top\" data-step=\"setup\"><span class=\"deck\">Sizga moslashamiz</span></header>";
  html += "<section class=\"setup\">";
  html += mascot_svg("idle");
  html += "<h2 class=\"sec\">Qanday mashq qilamiz?</h2><div class=\"chips\">";
  for (const char* k : {"light", "normal", "intense"})
    html += std::string("<button class=\"chip") + (intensity_ == k ? " current" : "") + "\" data-action=\"intensity:" + k + "\">" + esc(intensity_plain(k)) + "</button>";
  html += "</div>";
  html += "<h2 class=\"sec\">Avval nima haqida gaplashmoqchisiz?</h2><div class=\"chips\">";
  for (const auto& [id, label] : std::vector<std::pair<std::string, std::string>>{
           {"clinic", "Shifokor bilan"}, {"shop", "Doʼkonda"}, {"neighbours", "Qoʼşnilar bilan"}}) {
    bool exists = false;
    for (const auto& d : decks_) if (d.id == id) exists = true;
    if (!exists) continue;
    html += "<button class=\"chip" + std::string(goal_ == id ? " current" : "") + "\" data-action=\"goal:" + id + "\">" + esc(label) + "</button>";
  }
  html += "</div>";
  html += "<p class=\"small\">Bular keyin ham oʼzgartiriladi.</p>";
  html += "<button class=\"btn primary big\" data-action=\"setup_done\">Davom etish</button>";
  html += "</section>";
}

void render_roadmap(std::string& html) {
  const bool onboarding = !welcomed_;
  std::string start_id = decks_.empty() ? "" : decks_[0].id;
  if (placement_ == "goal" && !goal_.empty()) start_id = goal_;
  html += "<header class=\"top\"" + std::string(onboarding ? " data-step=\"roadmap\"" : "") + ">";
  if (!onboarding) html += "<button class=\"back\" data-action=\"home\" aria-label=\"Orqaga\">←</button>";
  html += "<span class=\"deck\">" + std::string(onboarding ? "Sizning yoʼlingiz" : "Yoʼl xaritasi") + "</span></header>";
  html += "<section class=\"roadmap\">";
  if (onboarding) {
    html += mascot_svg("idle");
    html += "<p class=\"lead\">" + std::string(placement_ == "goal"
            ? "Siz eshitishni yaxshi bilasiz — tanlagan vaziyatdan boshlaymiz."
            : "Siz asoslardan boshlaysiz — bu eng oson va toʼğri yoʼl.") + "</p>";
  }
  html += "<ol class=\"path-list\">";
  for (size_t d = 0; d < decks_.size(); d++) {
    bool unlocked = deck_unlocked(static_cast<int>(d));
    if (onboarding) unlocked = unlocked || decks_[d].id == start_id;
    bool current = decks_[d].id == start_id;
    bool is_goal = !goal_.empty() && decks_[d].id == goal_;
    std::string cls = "step";
    if (current) cls += " current";
    else if (is_goal) cls += " goal";
    else if (!unlocked) cls += " locked";
    html += "<li class=\"" + cls + "\">";
    html += "<span class=\"step-n\">" + std::to_string(d + 1) + "</span>";
    html += "<div class=\"step-b\"><b>" + esc(decks_[d].title) + "</b>";
    if (current) html += " <span class=\"tag\">" + std::string(onboarding ? "Siz shu yerdan boshlaysiz" : "Hozir shu yerdasiz") + "</span>";
    else if (is_goal) html += " <span class=\"tag goal-tag\">Maqsad</span>";
    else if (!unlocked) html += " <span class=\"tag\">🔒</span>";
    html += "<span class=\"step-c\">" + esc(deck_cando(decks_[d].id)) + "</span></div></li>";
  }
  html += "</ol>";
  if (onboarding) {
    if (!scorer_ready_) {
      html += "<button class=\"btn primary big\" data-action=\"onboarding_start\" disabled>Darslaringiz yuklanmoqda…</button>";
      loading_game_html(html, false);
      if (!scorer_error_.empty()) {
        html += "<p class=\"status\">Darslar yuklanmadi — qayta urinib koʼring</p>";
        html += "<button class=\"btn\" data-action=\"retry_scorer\">Qayta urinish</button>";
        if (debug_) html += "<p class=\"status\">" + esc(scorer_error_) + "</p>";
      }
    } else if (!audio_ok_) {
      // The lessons are ready; make sure a real sound plays on THIS phone
      // before letting her into a lesson (one tap, through the same engine).
      html += "<button class=\"btn primary big\" data-action=\"onboarding_start\" disabled>Boshlaymiz</button>";
      html += "<div class=\"probe\"><p>Boshlashdan oldin ovozni sinab koʼramiz: «Tinglang»ni bosing.</p>";
      html += "<button class=\"btn\" data-action=\"audio_probe\">Tinglang</button></div>";
      if (!audio_error_.empty()) {
        html += "<p class=\"status warn\" role=\"alert\">" + esc(audio_error_) + "</p>";
        html += "<p class=\"small\">Telefon ovozini yoqing yoki brauzerga ovozga ruxsat bering, keyin «Tinglang»ni qayta bosing.</p>";
      }
    } else {
      html += "<button class=\"btn primary big\" data-action=\"onboarding_start\">Boshlaymiz</button>";
      html += "<p class=\"small\">Darslaringiz tayyor. Boshlaymiz!</p>";
    }
  } else {
    html += "<button class=\"btn primary big\" data-action=\"home\">Uyga</button>";
  }
  html += "</section>";
}

void render_home(std::string& html) {
  int today = js_today();
  int due = due_count(today);
  int fresh = new_count();
  int want = std::min(session_size(), due + fresh);
  int mx = max_level();
  html += "<header class=\"top\"><span class=\"deck\">" + esc(deck_title()) +
          "</span><span class=\"streak\">🔥 " + std::to_string(streak_) + " kun</span></header>";
  html += "<section class=\"home\">";
  html += mascot_svg(want > 0 ? "idle" : "sleepy");
  html += "<p class=\"greet\">Salom, " + esc(display_name()) + "!</p>";
  html += "<nav class=\"path\" aria-label=\"Vaziyatlar\">";
  for (size_t d = 0; d < decks_.size(); d++) {
    bool unlocked = deck_unlocked(static_cast<int>(d));
    bool current = static_cast<int>(d) == deck_idx_;
    html += "<button class=\"chip" + std::string(current ? " current" : "") +
            (unlocked ? "" : " locked") + "\" data-action=\"deck:" + esc(decks_[d].id) + "\"" +
            (unlocked ? "" : " disabled") + ">";
    html += esc(decks_[d].title);
    if (!unlocked) html += " 🔒";
    else html += " <span class=\"chip-n\">" + std::to_string(mastered_in_deck(static_cast<int>(d))) +
                 "/" + std::to_string(decks_[d].phrases.size()) + "</span>";
    html += "</button>";
  }
  html += "</nav>";
  html += "<div class=\"levelrow\"><span class=\"badge\">Daraja " + std::to_string(deck_level_) +
          "</span><span class=\"pips\">";
  for (int l = 1; l <= mx; l++)
    html += std::string("<i class=\"pip") + (l <= deck_level_ ? " on" : "") + "\"></i>";
  html += "</span></div>";
  html += "<p class=\"progress-line\">Oʼzlashtirildi: " + std::to_string(mastered_total()) +
          " / " + std::to_string(cur().size()) + " · Kutubxona: " + std::to_string(mastered_all()) +
          " / " + std::to_string(phrases_.size()) + "</p>";
  if (want > 0) {
    html += "<p class=\"due-line\">Bugun: " + std::to_string(want) + " ta ibora · " +
            std::string(want >= 3 ? "~1 daqiqa" : "~30 soniya") + "</p>";
    html += "<button class=\"btn primary big\" data-action=\"start\"" +
            std::string(scorer_ready_ ? "" : " disabled") + ">" +
            std::string(scorer_ready_ ? "Bugungi mashq" : "Darslaringiz yuklanmoqda…") + "</button>";
  } else {
    html += "<p class=\"due-line calm\">Bugun bajarildi ✅ — ertaga davom etamiz</p>";
    html += "<button class=\"btn big\" data-action=\"practice\"" +
            std::string(scorer_ready_ ? "" : " disabled") + ">" +
            std::string(scorer_ready_ ? "Yana mashq qilish" : "Darslaringiz yuklanmoqda…") + "</button>";
  }
  html += "<p class=\"floor\">Kamida bitta karta — boʼldi. Oʼzingizni majburlashingiz shart emas.</p>";
  if (!when_.empty())
    html += "<p class=\"plan\">Reja: " + esc(when_label(when_)) + " — " + esc(intensity_label(intensity_)) + ".</p>";
  // "Bugun siz ayta olasiz": what she can already say out loud, in her own deck.
  {
    std::vector<int> can;
    for (int i : cur())
      if (phrases_[i].kind == 0 && prog_[i].stage >= 2) can.push_back(i);
    if (!can.empty()) {
      html += "<div class=\"cansay\"><h3>Bugun siz ayta olasiz:</h3><ul>";
      int n = 0;
      for (int i : can) {
        if (n++ >= 3) break;
        html += "<li><b>" + esc(phrases_[i].en) + "</b> <span>" + esc(phrases_[i].uz) + "</span></li>";
      }
      html += "</ul></div>";
    }
  }
  if (!goal_.empty() && deck_idx_ != 0)
    html += "<p class=\"small\">Maqsad: " + esc(deck_title()) + "</p>";
  if (!scorer_ready_) {
    loading_game_html(html, true);
    if (!scorer_error_.empty()) {
      html += "<p class=\"status\">Darslar yuklanmadi — qayta urinib koʼring</p>";
      html += "<button class=\"btn\" data-action=\"retry_scorer\">Qayta urinish</button>";
      if (debug_) html += "<p class=\"status\">" + esc(scorer_error_) + "</p>";
    }
  }
  html += "<button class=\"btn ghost\" data-action=\"roadmap\">Yoʼl xaritasi</button>";
  html += "<button class=\"btn ghost\" data-action=\"profile\">Profil</button>";
  html += "</section>";
}

void render_profile(std::string& html) {
  html += "<header class=\"top\"><span class=\"deck\">Profil</span><span class=\"streak\">🔥 " +
          std::to_string(streak_) + " kun</span></header>";
  html += "<section class=\"profile\">";
  html += mascot_svg("idle");
  html += "<button class=\"btn ghost\" data-action=\"toggle_mute\">" +
          std::string(muted_ ? "Ovoz: oʼchirilgan 🔇" : "Ovoz: yoqilgan 🔊") + "</button>";
  html += "<label class=\"namerow\">Ism <input class=\"nameinput\" data-field=\"name\" maxlength=\"20\" value=\"" +
          esc(display_name()) + "\" autocomplete=\"off\"></label>";
  html += "<div class=\"stats\">";
  auto stat = [&](const std::string& label, const std::string& value) {
    html += "<div class=\"stat\"><span class=\"stat-v\">" + esc(value) +
            "</span><span class=\"stat-l\">" + esc(label) + "</span></div>";
  };
  stat("Oʼzlashtirildi", std::to_string(mastered_total()) + " / " + std::to_string(cur().size()));
  stat("Daraja", std::to_string(deck_level_) + " / " + std::to_string(max_level()));
  stat("Yulduzlar", std::to_string(stars_total()) + " / " + std::to_string(cur().size() * 3));
  stat("Bugungi seriya", std::to_string(streak_) + " kun");
  stat("Eng uzun seriya", std::to_string(best_streak_) + " kun");
  stat("Mashqlar", std::to_string(total_sessions_));
  stat("Yaxshi javoblar", std::to_string(total_good_));
  stat("Qayta urinishlar", std::to_string(total_closes_));
  html += "</div>";
  // Badges: earned from what she actually did, never random, never lost.
  struct Badge { const char* title; const char* icon; bool earned; };
  Badge badges[] = {
    {"Birinchi mashq", "🌱", total_sessions_ >= 1},
    {"3 kunlik seriya", "🔥", best_streak_ >= 3},
    {"10 ibora", "⭐", mastered_all() >= 10},
  };
  html += "<h2 class=\"sec\">Nishonlar</h2><div class=\"badges\">";
  for (const auto& b : badges)
    html += "<span class=\"ach" + std::string(b.earned ? " on" : "") + "\">" + b.icon + " " +
            esc(b.title) + (b.earned ? " ✓" : "") + "</span>";
  html += "</div>";
  if (confirm_reset_) {
    html += "<div class=\"confirm\"><p>Hamma natija va yulduzlar tozalanadi. Ismingiz qoladi. Davom etamizmi?</p>";
    html += "<button class=\"btn danger\" data-action=\"reset_do\">Ha, tozalash</button>";
    html += "<button class=\"btn\" data-action=\"reset_cancel\">Bekor qilish</button></div>";
  } else {
    html += "<button class=\"btn ghost\" data-action=\"reset_ask\">Progressni tozalash</button>";
  }
  html += "<button class=\"btn\" data-action=\"force_update\">Yangilash (yangi versiya)</button>";
  html += "<button class=\"btn primary big\" data-action=\"home\">Uyga</button>";
  if (!version_.empty()) html += "<p class=\"small\">Versiya: " + esc(version_) + "</p>";
  html += "</section>";
}

// Listening card (beginner ladder, module-learning-flow.md): hear one word of a
// minimal pair and pick it. No microphone, no scorer needed — so a fresh
// learner's very first win is one tap away, even while the checker still loads.
void render_listen_card(std::string& html, int i) {
  const Phrase& p = phrases_[i];
  std::vector<std::string> pair = split_pair(p.pair);
  std::string w1 = pair.size() > 0 ? pair[0] : p.en;
  std::string w2 = pair.size() > 1 ? pair[1] : "";
  std::string tgt = word_slug(w1);
  bool right = kind_ == Kind::Good && revealed_;

  html += "<main class=\"card listen\" data-id=\"" + esc(p.id) + "\">";
  html += "<p class=\"listen-q\">Qaysi soʼzni eşitdingiz?</p>";
  if (right) {
    html += "<p class=\"en\">" + esc(w1) + "</p><p class=\"uz\">" + esc(p.uz) + "</p>";
  }
  html += "<div class=\"choices\">";
  for (const std::string& w : {w1, w2}) {
    if (w.empty()) continue;
    bool mine = word_slug(w) == tgt;
    std::string cls = "choice";
    if (right) cls += mine ? " right" : " dim";
    else if (kind_ == Kind::Close && mine) cls += " hint";
    html += "<button class=\"" + cls + "\" data-action=\"choose:" + esc(word_slug(w)) + "\"" +
            (right ? " disabled" : "") + ">" + esc(w) + "</button>";
  }
  html += "</div></main>";

  {
    std::string mood = "idle";
    if (right) mood = "cheer";
    else if (kind_ == Kind::Close) mood = "retry";
    html += mascot_svg(mood);
  }
  html += "<div class=\"stars\" aria-hidden=\"true\">" + std::string(stars_html(prog_[i].stage)) + "</div>";

  std::string verdict = flash_;
  if (verdict.empty()) {
    if (right) verdict = praise();
    else if (kind_ == Kind::Close) verdict = "Yana bir bor";
  }
  html += "<div class=\"verdict\" aria-live=\"polite\">" + esc(verdict) + "</div>";
  if (kind_ == Kind::Close && !right)
    html += "<div class=\"detail\">Eşiting va toʼğri soʼzni tanlang</div>";
  else
    html += "<div class=\"detail\"></div>";

  html += "<div class=\"actions\">";
  html += "<button class=\"btn primary\" data-action=\"play\">Tinglang</button>";
  html += "</div>";

  bool last = qpos_ + 1 >= static_cast<int>(queue_.size());
  html += "<nav class=\"nav one\">";
  html += "<button class=\"btn ghost\" data-action=\"next\">" +
          std::string(last ? "Tugatish" : "Keyingi") + "</button>";
  html += "</nav>";
}

void render_card(std::string& html) {
  int i = queue_[qpos_];
  const Phrase& p = phrases_[i];
  bool recall = is_recall(i);
  bool hide_en = recall && !revealed_;

  html += "<header class=\"top\">";
  html += "<button class=\"back\" data-action=\"home\" aria-label=\"Orqaga\">←</button>";
  html += "<span class=\"deck\">" + esc(deck_title()) + "</span>";
  html += "<span class=\"dots\" aria-hidden=\"true\">";
  for (size_t k = 0; k < queue_.size(); k++)
    html += std::string("<i class=\"dot") + (static_cast<int>(k) < qpos_ ? " done" : (static_cast<int>(k) == qpos_ ? " now" : "")) + "\"></i>";
  html += "</span><span class=\"counter\" hidden>" + std::to_string(qpos_ + 1) + " / " +
          std::to_string(queue_.size()) + "</span></header>";

  if (p.kind == 1) { render_listen_card(html, i); return; }

  std::string cls = "card";
  if (kind_ == Kind::Good) cls += " pop";
  else if (kind_ == Kind::Close || kind_ == Kind::NotHeard) cls += " shake";
  html += "<main class=\"" + cls + "\" data-id=\"" + esc(p.id) + "\">";
  if (hide_en) {
    html += "<p class=\"uz big\">" + esc(p.uz) + "</p>";
    html += "<p class=\"cue\">Inglizcha ayting</p>";
  } else {
    html += "<p class=\"en\">" + esc(p.en) + "</p><p class=\"uz\">" + esc(p.uz) + "</p>";
  }
  html += "</main>";

  if (!hint_done_ && kind_ == Kind::None && !recording_ && !scoring_)
    html += "<p class=\"hint\">Tinglang, keyin takrorlang</p>";

  {
    std::string mood = "idle";
    if (recording_) mood = "listening";
    else if (scoring_) mood = "thinking";
    else if (kind_ == Kind::Good) mood = "cheer";
    else if (kind_ == Kind::Close || kind_ == Kind::NotHeard) mood = "retry";
    html += mascot_svg(mood);
  }

  html += "<div class=\"stars\" aria-hidden=\"true\">" + std::string(stars_html(prog_[i].stage)) + "</div>";

  std::string verdict, detail;
  if (!flash_.empty()) {
    verdict = flash_;
  } else if (recording_) {
    verdict = "";   // rendered below as a live listening indicator
  } else if (scoring_) {
    verdict = "Tinglayapman…";
  } else if (kind_ == Kind::Good) {
    verdict = praise();
  } else if (kind_ == Kind::NotHeard) {
    verdict = "Eshitilmadi — yana bir bor";
  } else if (kind_ == Kind::Close) {
    verdict = "Yana bir bor";
  }
  if (recording_ && flash_.empty()) {
    html += "<div class=\"verdict\" aria-live=\"polite\"><span class=\"rec\">"
            "<span class=\"rec-dot\"></span>Gapiring…"
            "<span class=\"bars\" aria-hidden=\"true\"><i></i><i></i><i></i><i></i></span></span></div>";
  } else {
    html += "<div class=\"verdict\" aria-live=\"polite\">" + esc(verdict) + "</div>";
  }
  if (kind_ == Kind::Close && !pointer_word_.empty() && flash_.empty()) {
    // Remediation: the missed word is the hero, with its own audio clip.
    html += "<p class=\"pointer\">" + esc(pointer_word_) + "</p>";
    std::string sub = pointer_omitted_ ? "aytilmadi" : (!pointer_sound_.empty() ? "/" + pointer_sound_ + "/" : "");
    html += "<div class=\"detail\">" + esc(sub) + "</div>";
  } else {
    html += "<div class=\"detail\">" + esc(detail) + "</div>";
  }

  html += "<div class=\"actions\">";
  if (!hide_en) {
    html += "<button class=\"btn\" data-action=\"play\">Tinglang</button>";
    html += "<button class=\"btn\" data-action=\"play_slow\">Sekin</button>";
  } else {
    html += "<button class=\"btn\" disabled>Eshitish</button>";
  }
  if (recording_) {
    html += "<button class=\"btn primary\" data-action=\"stop\">Toʼxtatish</button>";
  } else {
    html += "<button class=\"btn primary\" data-action=\"record\"" +
            std::string(scorer_ready_ ? "" : " disabled") + ">Gapiring</button>";
  }
  html += "</div>";

  bool last = qpos_ + 1 >= static_cast<int>(queue_.size());
  html += "<nav class=\"nav one\">";
  html += "<button class=\"btn ghost\" data-action=\"next\">" +
          std::string(last ? "Tugatish" : "Keyingi") + "</button>";
  html += "</nav>";

  if (!scorer_ready_) {
    loading_game_html(html, true);
    if (!scorer_error_.empty()) {
      html += "<p class=\"status\">Darslar yuklanmadi — qayta urinib koʼring</p>";
      html += "<button class=\"btn\" data-action=\"retry_scorer\">Qayta urinish</button>";
      if (debug_) html += "<p class=\"status\">" + esc(scorer_error_) + "</p>";
    }
  }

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

void render_summary(std::string& html) {
  const char* cheer = session_good_ >= 4 ? "Ajoyib!" : (session_good_ >= 2 ? "Zoʼr!" : "Davom etamiz!");
  html += "<section class=\"summary\">";
  html += mascot_svg("cheer");
  html += "<div class=\"confetti\" aria-hidden=\"true\"><i></i><i></i><i></i><i></i><i></i>"
          "<i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>";
  html += "<h2 class=\"cheer\">" + std::string(cheer) + "</h2>";
  html += "<p class=\"summary-line\">" + std::string(practice_ ? "Erkin mashq: " : "Bu mashqda: ") +
          std::to_string(session_good_) + " ta ibora — yaxshi</p>";
  html += "<p class=\"streak-big\">🔥 " + std::to_string(streak_) + " kun</p>";
  if (streak_ == 3 || streak_ == 7 || streak_ == 14 || streak_ == 30) {
    html += "<p class=\"milestone\">Seriya: " + std::to_string(streak_) + " kun! Ajoyib davom!</p>";
  }
  html += "<p class=\"progress-line\">Oʼzlashtirildi: " + std::to_string(mastered_total()) +
          " / " + std::to_string(cur().size()) + " · Daraja " + std::to_string(deck_level_) +
          "</p>";
  if (!session_learned_.empty()) {
    html += "<div class=\"cansay\"><h3>Endi siz ayta olasiz:</h3><ul>";
    int n = 0;
    for (int i : session_learned_) {
      if (n++ >= 3) break;
      if (phrases_[i].kind != 0) continue;
      html += "<li><b>" + esc(phrases_[i].en) + "</b> <span>" + esc(phrases_[i].uz) + "</span></li>";
    }
    html += "</ul></div>";
  }
  html += "<div class=\"ask\"><p>Qachon mashq qilamiz?</p><div class=\"chips\">";
  for (const char* k : {"baby", "morning", "evening"})
    html += std::string("<button class=\"chip") + (when_ == k ? " current" : "") + "\" data-action=\"when:" + k + "\">" + esc(when_label(k)) + "</button>";
  html += "</div></div>";
  if (when_.empty()) html += "<p class=\"small\">Tanlasangiz, uy sahifasida eslatib turamiz.</p>";
  html += "<div class=\"ask\"><p>Keyingi safar nima haqida gaplashamiz?</p><div class=\"chips\">";
  for (const auto& [id, label] : std::vector<std::pair<std::string, std::string>>{
           {"clinic", "Shifokor bilan"}, {"shop", "Doʼkonda"}, {"neighbours", "Qoʼşnilar bilan"}}) {
    bool exists = false;
    for (const auto& d : decks_) if (d.id == id) exists = true;
    if (!exists) continue;
    html += "<button class=\"chip" + std::string(goal_ == id ? " current" : "") +
            "\" data-action=\"goal:" + id + "\">" + esc(label) + "</button>";
  }
  html += "</div></div>";
  html += "<button class=\"btn\" data-action=\"force_update\">Yangilash (yangi versiya)</button>";
  html += "<button class=\"btn primary big\" data-action=\"home\">Uyga</button>";
  if (!version_.empty()) html += "<p class=\"small\">Versiya: " + esc(version_) + "</p>";
  html += "</section>";
}

void render() {
  std::string html;
  if (screen_ == Screen::Card && (queue_.empty() || qpos_ < 0 ||
                                  qpos_ >= static_cast<int>(queue_.size()))) {
    screen_ = Screen::Home;   // a card always has a queue to stand on
    queue_.clear();
    reset_card_ui();
    save_state();
  }
  if (phrases_.empty()) {
    html = "<p class=\"status\">" + esc(flash_.empty() ? "Yuklanmoqda…" : flash_) + "</p>";
  } else if (screen_ == Screen::Welcome) {
    render_welcome(html);
  } else if (screen_ == Screen::Quiz) {
    render_quiz(html);
  } else if (screen_ == Screen::Setup) {
    render_setup(html);
  } else if (screen_ == Screen::Roadmap) {
    render_roadmap(html);
  } else if (screen_ == Screen::Home) {
    render_home(html);
  } else if (screen_ == Screen::Card) {
    render_card(html);
  } else if (screen_ == Screen::Profile) {
    render_profile(html);
  } else {
    render_summary(html);
  }
  val document = val::global("document");
  document.call<val>("getElementById", std::string("app")).set("innerHTML", html);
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

// Slug shared with the audio build (tools/make_audio.py): lowercase a-z0-9.
std::string word_slug(const std::string& w) {
  std::string out;
  for (unsigned char c : w) {
    if (c >= 'A' && c <= 'Z') out += static_cast<char>(c - 'A' + 'a');
    else if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) out += static_cast<char>(c);
  }
  return out;
}

// A Good or Close verdict updates the phrase's spaced-repetition state.
void apply_verdict(int i) {
  int today = js_today();
  if (practice_) {
    if (kind_ == Kind::Good) {
      combo_++;
      session_learned_.push_back(i);
      session_good_++;
      js_vibrate(1);
      js_sfx("good");
    } else if (kind_ == Kind::Close || kind_ == Kind::NotHeard) {
      combo_ = 0;
      js_vibrate(2);
      if (kind_ == Kind::Close) js_sfx("close");
    }
    return;
  }
  Prog& p = prog_[i];
  if (kind_ == Kind::Good) {
    int level_before = deck_level_;
    combo_++;
    session_learned_.push_back(i);
    bool was_retry = retried_[i];
    if (was_retry) {
      p.stage = std::max(p.stage, 1);
      p.due = today + 1;
    } else {
      p.stage = std::min(p.stage + 1, kMaxStage);
      p.due = today + kIntervals[p.stage - 1];
    }
    p.closes = 0;
    session_good_++;
    maybe_level_up();
    save_state();
    js_vibrate(1);
    js_sfx(deck_level_ > level_before ? "levelup" : "good");
  } else if (kind_ == Kind::Close) {
    combo_ = 0;
    p.closes++;
    total_closes_++;
    // Stage is never demoted: mastering a phrase cannot be lost by a later
    // miss (the curriculum invariant: mastered count never decreases).
    p.due = today;
    if (!retried_[i]) {
      retried_[i] = true;
      queue_.push_back(i);   // one retry later in this session
    }
    save_state();
    js_vibrate(2);
    js_sfx("close");
  } else if (kind_ == Kind::NotHeard) {
    combo_ = 0;
    js_vibrate(2);
  }
}

void complete_session() {
  int today = js_today();
  if (!practice_ && session_good_ > 0) {
    if (last_day_ == today) {
      // already counted today
    } else if (last_day_ == today - 1) {
      streak_++;
    } else {
      streak_ = 1;
    }
    last_day_ = today;
    best_streak_ = std::max(best_streak_, streak_);
    total_sessions_++;
    total_good_ += session_good_;
    if (streak_ == 3 || streak_ == 7 || streak_ == 14 || streak_ == 30) js_sfx("streak");
  }
  screen_ = Screen::Summary;
  queue_.clear();
  reset_card_ui();
  save_state();
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE void sp_init() { render(); }

// Background scorer updates repaint Home/Card, but never while the learner is
// typing a name on Welcome/Profile (a repaint would replace the input).
void render_if_not_typing() {
  if (screen_ == Screen::Welcome || screen_ == Screen::Profile) return;
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_scorer_ready(int threads) {
  (void)threads;
  scorer_ready_ = true;
  scorer_error_.clear();
  scorer_progress_.clear();
  loading_started_ = -1;
  progress_changed_ = -1;
  last_progress_seen_.clear();
  render_if_not_typing();
}

// Called by glue every ~2.2 s: while something is still downloading, rotate
// Bulbulcha's quote (never repeating one before all have been shown) and keep
// the loading mood alive — or switch to the calm "waiting" mood when real
// progress has not moved for 4 s.
EMSCRIPTEN_KEEPALIVE void sp_loading_tick() {
  if (phrases_.empty() || !loading_active()) return;
  if (screen_ == Screen::Profile || screen_ == Screen::Quiz || screen_ == Screen::Setup) return;
  advance_quote();
  if (screen_ == Screen::Welcome) update_welcome_loading_dom();
  else render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_scorer_progress(const char* text) {
  scorer_progress_ = text ? text : "";
  render_if_not_typing();
}

EMSCRIPTEN_KEEPALIVE void sp_set_scorer_error(const char* message) {
  scorer_error_ = message ? message : "xato";
  render_if_not_typing();
}

// Calibration aid: ?debug=1 shows the internal probabilities and lets the
// owner copy the raw result. Never shown to the learner in normal use.
EMSCRIPTEN_KEEPALIVE void sp_set_version(const char* v) {
  version_ = v ? v : "";
  render_if_not_typing();
}

EMSCRIPTEN_KEEPALIVE void sp_set_debug(int on) {
  debug_ = on != 0;
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_deck(const char* decks_tsv, const char* phrases_tsv) {
  decks_.clear();
  phrases_.clear();
  auto split = [](const std::string& line) {
    std::vector<std::string> cols;
    size_t start = 0;
    while (true) {
      size_t t = line.find('\t', start);
      if (t == std::string::npos) { cols.push_back(line.substr(start)); break; }
      cols.push_back(line.substr(start, t - start));
      start = t + 1;
    }
    return cols;
  };
  {
    std::string text = decks_tsv ? decks_tsv : "";
    size_t pos = 0;
    while (pos < text.size()) {
      size_t end = text.find('\n', pos);
      if (end == std::string::npos) end = text.size();
      std::string line = text.substr(pos, end - pos);
      pos = end + 1;
      if (line.empty()) continue;
      auto cols = split(line);
      if (cols.size() < 2) continue;
      decks_.push_back({cols[0], cols[1], {}});
    }
  }
  {
    std::string text = phrases_tsv ? phrases_tsv : "";
    size_t pos = 0;
    while (pos < text.size()) {
      size_t end = text.find('\n', pos);
      if (end == std::string::npos) end = text.size();
      std::string line = text.substr(pos, end - pos);
      pos = end + 1;
      if (line.empty()) continue;
      auto cols = split(line);
      if (cols.size() < 5) continue;
      int level = std::atoi(cols[3].c_str());
      int kind = (cols.size() > 5 && cols[5] == "listen") ? 1 : 0;
      std::string pair = cols.size() > 6 ? cols[6] : "";
      int warm = cols.size() > 7 ? std::atoi(cols[7].c_str()) : 0;
      int idx = static_cast<int>(phrases_.size());
      phrases_.push_back({cols[0], cols[1], cols[2], level < 1 ? 1 : level, cols[4], kind, pair, warm});
      for (auto& d : decks_)
        if (d.id == cols[4]) { d.phrases.push_back(idx); break; }
    }
  }
  if (decks_.empty()) decks_.push_back({"", "Klinikada", {}});
  deck_idx_ = 0;
  screen_ = Screen::Home;
  queue_.clear();
  reset_card_ui();
  flash_.clear();
  load_state();
  {
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("setMuted", muted_);
  }
  maybe_level_up();
  if (resumed_) screen_ = Screen::Card;
  else if (!welcomed_) screen_ = Screen::Welcome;
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_action(const char* action) {
  std::string a = action ? action : "";
  flash_.clear();
  if (phrases_.empty()) { render(); return; }
  if (a != "next") auto_armed_ = false;
  if (a != "reset_ask" && a != "reset_do" && a != "reset_cancel") confirm_reset_ = false;
  if ((a == "start" || a == "practice" || a == "onboarding_start") && !scorer_ready_) {
    render();
    return;   // never start a lesson before the lessons are downloaded
  }

  if (screen_ == Screen::Quiz) {
    if (a == "quiz_play" || a == "play") {
      if (quiz_i_ < static_cast<int>(quiz_items_.size()))
        js_play_word(word_slug(phrases_[quiz_items_[quiz_i_]].en));
      render();
      return;
    }
    if (a.rfind("choose:", 0) == 0 && quiz_i_ < static_cast<int>(quiz_items_.size())) {
      int idx = quiz_items_[quiz_i_];
      bool right = a.substr(7) == word_slug(phrases_[idx].en);
      if (right) quiz_correct_++; else quiz_misses_++;
      quiz_i_++;
      if (quiz_misses_ >= kQuizStopMisses || quiz_i_ >= static_cast<int>(quiz_items_.size())) {
        placement_ = quiz_correct_ >= kQuizStrongCorrect ? "goal" : "beginner";
        if (intensity_.empty()) intensity_ = "normal";
        screen_ = Screen::Setup;
        save_state();
        render();
      } else {
        render();
        js_play_word(word_slug(phrases_[quiz_items_[quiz_i_]].en));
      }
      return;
    }
    render();
    return;
  }
  if (screen_ == Screen::Setup) {
    if (a.rfind("intensity:", 0) == 0) {
      std::string k = a.substr(10);
      if (k == "light" || k == "normal" || k == "intense") intensity_ = k;
      save_state();
      render();
      return;
    }
    if (a.rfind("goal:", 0) == 0) {
      std::string id = a.substr(5);
      for (const auto& d : decks_) if (d.id == id) goal_ = id;
      save_state();
      render();
      return;
    }
    if (a == "setup_done") {
      screen_ = Screen::Roadmap;
      save_state();
      render();
      return;
    }
    if (a == "retry_scorer") {
      scorer_error_.clear();
      scorer_progress_.clear();
      val sp = val::global("spontalearn");
      if (!sp.isUndefined()) sp.call<void>("retryScorer");
      render();
      return;
    }
    render();
    return;
  }
  if (screen_ == Screen::Roadmap) {
    if (a == "audio_probe") {
      audio_error_.clear();
      if (!quiz_items_.empty()) js_play_word(word_slug(phrases_[quiz_items_[0]].en));
      else {
        for (int i : decks_.empty() ? std::vector<int>{} : decks_[0].phrases)
          if (phrases_[i].kind == 0) { js_play_audio(phrases_[i].id, false); break; }
      }
      render();
      return;
    }
    if (a == "onboarding_start") {
      if (!scorer_ready_ || !audio_ok_) { render(); return; }
      welcomed_ = true;
      std::string start_id = decks_.empty() ? "" : decks_[0].id;
      if (placement_ == "goal") {
        if (goal_.empty() && decks_.size() > 1) goal_ = decks_[1].id;
        if (!goal_.empty()) {
          start_id = goal_;
          if (std::find(goals_.begin(), goals_.end(), goal_) == goals_.end()) goals_.push_back(goal_);
        }
      }
      for (size_t d = 0; d < decks_.size(); d++)
        if (decks_[d].id == start_id) set_current_deck(static_cast<int>(d));
      build_session();
      if (!queue_.empty()) screen_ = Screen::Card;
      else { screen_ = Screen::Home; queue_.clear(); reset_card_ui(); }
      save_state();
      if (screen_ == Screen::Card) maybe_autoplay_current();
      render();
      return;
    }
    if (a == "retry_scorer") {
      scorer_error_.clear();
      scorer_progress_.clear();
      val sp = val::global("spontalearn");
      if (!sp.isUndefined()) sp.call<void>("retryScorer");
      render();
      return;
    }
    if (a == "home") {
      screen_ = Screen::Home;
      render();
      return;
    }
    render();
    return;
  }

  if (a.rfind("deck:", 0) == 0) {
    std::string id = a.substr(5);
    for (size_t d = 0; d < decks_.size(); d++) {
      if (decks_[d].id == id && deck_unlocked(static_cast<int>(d))) {
        set_current_deck(static_cast<int>(d));
        screen_ = Screen::Home;
        queue_.clear();
        reset_card_ui();
        save_state();
        render();
        return;
      }
    }
    return;
  }
  if (a == "copy") {
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("copy", last_raw_);
    return;
  }
  if (a == "start") {
    build_session();
    if (!queue_.empty()) { screen_ = Screen::Card; }
    else { screen_ = Screen::Home; queue_.clear(); reset_card_ui(); }
    save_state();
    if (screen_ == Screen::Card) maybe_autoplay_current();
    render();
    return;
  }
  if (a == "welcome_done") {
    start_quiz();
    return;
  }
  if (a == "bulbul") {
    advance_quote();
    last_tap_ = emscripten_get_now();
    js_sfx("close");   // soft tick through the one audio engine
    if (screen_ == Screen::Welcome) update_welcome_loading_dom();
    else render();
    return;
  }
  if (a == "roadmap") {
    screen_ = Screen::Roadmap;
    queue_.clear();
    reset_card_ui();
    render();
    return;
  }
  if (a == "retry_scorer") {
    scorer_error_.clear();
    scorer_progress_.clear();
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("retryScorer");
    render();
    return;
  }
  if (a == "practice") {
    build_practice();
    if (!queue_.empty()) { screen_ = Screen::Card; }
    else { screen_ = Screen::Home; queue_.clear(); reset_card_ui(); }
    save_state();
    if (screen_ == Screen::Card) maybe_autoplay_current();
    render();
    return;
  }
  if (a == "home") {
    screen_ = Screen::Home;
    queue_.clear();
    reset_card_ui();
    save_state();   // leaving the session abandons it
    render();
    return;
  }
  if (a == "force_update") {
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("forceUpdate");
    return;
  }
  if (a == "reset_ask") {
    confirm_reset_ = true;
    render();
    return;
  }
  if (a == "reset_cancel") {
    confirm_reset_ = false;
    render();
    return;
  }
  if (a == "reset_do") {
    // Wipe progress, keep who she is: name and sound preference stay.
    for (auto& p : prog_) { p.stage = 0; p.due = 0; p.closes = 0; }
    std::fill(levels_.begin(), levels_.end(), 1);
    deck_idx_ = 0;
    deck_level_ = 1;
    streak_ = 0;
    best_streak_ = 0;
    last_day_ = -1;
    total_sessions_ = 0;
    total_good_ = 0;
    total_closes_ = 0;
    hint_done_ = false;
    combo_ = 0;
    when_.clear();
    goal_.clear();
    goals_.clear();
    intensity_ = "normal";
    placement_ = "beginner";
    session_learned_.clear();
    confirm_reset_ = false;
    screen_ = Screen::Home;
    queue_.clear();
    reset_card_ui();
    save_state();
    render();
    return;
  }
  if (a == "toggle_mute") {
    muted_ = !muted_;
    save_state();
    val sp = val::global("spontalearn");
    if (!sp.isUndefined()) sp.call<void>("setMuted", muted_);
    render();
    return;
  }
  if (a == "profile") {
    screen_ = Screen::Profile;
    queue_.clear();
    reset_card_ui();
    save_state();
    render();
    return;
  }
  if (a == "next") {
    go_next();
    return;
  }
  if (a.rfind("when:", 0) == 0) {
    when_ = a.substr(5);
    save_state();
    render();
    return;
  }
  if (a.rfind("goal:", 0) == 0) {
    std::string id = a.substr(5);
    for (size_t d = 0; d < decks_.size(); d++) {
      if (decks_[d].id == id) {
        goal_ = id;
        if (std::find(goals_.begin(), goals_.end(), id) == goals_.end()) goals_.push_back(id);
        set_current_deck(static_cast<int>(d));
        save_state();
        break;
      }
    }
    render();
    return;
  }
  if (screen_ != Screen::Card) { render(); return; }
  int i = queue_[qpos_];
  if (a == "play") {
    if (phrases_[i].kind == 1) {
      js_play_word(word_slug(phrases_[i].en));
    } else if (!is_recall(i) || revealed_) {
      js_play_audio(phrases_[i].id, false);
    }
  } else if (a == "play_slow") {
    if (phrases_[i].kind == 0 && (!is_recall(i) || revealed_)) js_play_audio(phrases_[i].id, true);
  } else if (phrases_[i].kind == 1 && a.rfind("choose:", 0) == 0) {
    std::string pick = a.substr(7);
    std::string target = word_slug(phrases_[i].en);
    if (pick == target) {
      if (kind_ != Kind::Good) {
        clear_verdict();
        kind_ = Kind::Good;
        revealed_ = true;
        apply_verdict(i);   // counts as a pass, schedules the phrase
        save_state();
        if (!debug_) {
          auto_armed_ = true;
          val sp = val::global("spontalearn");
          if (!sp.isUndefined()) sp.call<void>("scheduleAutoNext");
        }
      }
    } else {
      // Gentle retry: hear it again, no schedule penalty, try once more.
      clear_verdict();
      kind_ = Kind::Close;
      revealed_ = false;
      combo_ = 0;
      save_state();
      js_vibrate(2);
      js_sfx("close");
      js_play_word(target);
    }
    render();
    return;
  } else if (a == "record") {
    recording_ = true;
    scoring_ = false;
    last_raw_.clear();
    clear_verdict();
    js_vibrate(3);
    render();
    js_call("startRecording");
  } else if (a == "stop") {
    recording_ = false;
    render();
    js_call("stopRecording");
  }
  render();
}

// Called by glue.js once the recording is decoded to mono 16 kHz Float32.
EMSCRIPTEN_KEEPALIVE void sp_on_samples(const float* pcm, int n) {
  (void)pcm;
  recording_ = false;
  if (n <= 0) {
    scoring_ = false;
    kind_ = Kind::NotHeard;
    render();
    return;
  }
  scoring_ = true;
  clear_verdict();
  render();
  int i = queue_[qpos_];
  val sp = val::global("spontalearn");
  if (!sp.isUndefined()) sp.call<void>("score", phrases_[i].id);
}

// Called by glue.js with Pronunciada's result JSON for the current phrase.
EMSCRIPTEN_KEEPALIVE void sp_on_result(const char* result_json, double seconds) {
  scoring_ = false;
  last_raw_ = result_json ? result_json : "";
  try {
    json result = json::parse(last_raw_.empty() ? "{}" : last_raw_);
    if (result.contains("error")) {
      flash_ = "Eşitib boʼlmadi — yana bir bor";
      render();
      return;
    }
    judge(result, seconds);
  } catch (...) {
    flash_ = "Eşitib boʼlmadi — yana bir bor";
    render();
    return;
  }
  revealed_ = true;
  if (screen_ == Screen::Card) {
    int i = queue_[qpos_];
    bool was_recall = is_recall(i);
    apply_verdict(i);
    if (kind_ == Kind::Good && !hint_done_) { hint_done_ = true; save_state(); }
    if (kind_ == Kind::Close) {
      val sp = val::global("spontalearn");
      std::string slug = word_slug(pointer_word_);
      if (!sp.isUndefined()) {
        if (!slug.empty())
          sp.call<void>("playRemediation", slug, phrases_[i].id);
        else if (was_recall)
          sp.call<void>("playAudio", phrases_[i].id);
      }
    }
    if (kind_ == Kind::Good && !debug_) {
      auto_armed_ = true;
      val sp = val::global("spontalearn");
      if (!sp.isUndefined()) sp.call<void>("scheduleAutoNext");
    }
    save_state();   // reveal + verdict survive a reload; never applied twice
  }
  render();
}

// Called by glue.js after the short "Yaxshi!" celebration; only advances if
// the Good verdict is still the current state (manual taps disarm it).
EMSCRIPTEN_KEEPALIVE void sp_auto_advance() {
  if (!auto_armed_ || screen_ != Screen::Card || kind_ != Kind::Good) return;
  go_next();
}

EMSCRIPTEN_KEEPALIVE void sp_set_name(const char* name) {
  std::string n = name ? name : "";
  while (!n.empty() && (n.front() == ' ' || n.front() == '\t')) n.erase(n.begin());
  while (!n.empty() && (n.back() == ' ' || n.back() == '\t')) n.pop_back();
  if (n.size() > 20) n = n.substr(0, 20);
  name_ = n;
  save_state();
  // On Welcome the input already shows the name; re-rendering mid-blur would
  // replace the button before its click lands. Only the Profile editor needs
  // an immediate re-render; a blur that fires while another screen is being
  // replaced must never re-enter render() (innerHTML throws mid-removal).
  if (screen_ == Screen::Profile) render();
}

// Audio engine callbacks: a real playback succeeded / a tap-initiated one failed.
EMSCRIPTEN_KEEPALIVE void sp_on_audio_ok() {
  bool was = audio_ok_;
  audio_ok_ = true;
  audio_error_.clear();
  if (!was || screen_ == Screen::Roadmap || screen_ == Screen::Quiz || screen_ == Screen::Home) {
    if (screen_ == Screen::Home || screen_ == Screen::Roadmap || screen_ == Screen::Quiz) render();
  }
}

EMSCRIPTEN_KEEPALIVE void sp_set_audio_error(const char* message) {
  audio_error_ = message ? message : "Ovoz chiqmadi — yana bir marta bosing";
  flash_ = audio_error_;
  render();
}

EMSCRIPTEN_KEEPALIVE void sp_set_error(const char* message) {
  flash_ = message ? message : "";
  recording_ = false;
  scoring_ = false;
  render();
}

}  // extern "C"
