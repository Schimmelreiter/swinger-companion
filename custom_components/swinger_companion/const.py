"""Constants for Swinger Companion."""

DOMAIN = "swinger_companion"

CONF_PERSON = "person"
CONF_WEBHOOK_ID = "webhook_id"
CONF_KEY = "key"  # AES-256-GCM key (base64url), shared with the userscripts through the webhook address fragment
CONF_SIGN = "sign"  # secret for signed picture addresses
CONF_PLATFORM = "platform"
CONF_NICK = "nick"
CONF_UID = "uid"

SUBENTRY_ACCOUNT = "account"
SUBENTRY_FICKLISTE = "fickliste"  # 0.7: feste Gruppe für das Personengerät und alle Personen der Fickliste

PLATFORM_NAMES = {"joyclub": "JOYclub", "poppen": "Poppen"}

STATUS_WANT = "want"
STATUS_DONE = "done"
STATUS_NO = "no"
STATUS_NEVER = "never"

PAYLOAD_FORMAT = "swinger-companion"
MAX_BODY = 32 * 1024 * 1024
MAX_THUMB = 200 * 1024
MAX_PIC = 8 * 1024 * 1024  # one full picture; Home Assistant accepts at most 16 MB per request (twice base64)
MAX_PART = 6 * 1024 * 1024  # one part of a video (the script sends at most 5 MB, about one HLS piece)
MAX_VIDEO = 4 * 1024 * 1024 * 1024  # one whole video
NEED_PICS_MAX = 50  # missing pictures asked for per answer

SIGNAL_UPDATE = f"{DOMAIN}_update_{{}}"
THUMB_URL = "/api/swinger_companion/thumb/{entry_id}/{pid}"
F3M_URL = "/api/swinger_companion/f3m/{entry_id}/{sha}"  # 0.23: Dateien von Format 3, signiert
PIC_URL = "/api/swinger_companion/pic/{entry_id}/{pid}/{key}"
PIC_DIR = "swinger_companion"  # below the configuration directory

# ---------- 0.7: Termine, Nachrichten, Abruf durch Home Assistant (aus ha-joyclub) ----------
PLATFORM_NAMES.setdefault("xhamster", "xHamster")
PLATFORM_NAMES.setdefault("eronity", "eroNity")  # 0.18.2: eroNity-Konten werden Geräte (Prüfläufe, Fickliste)

# Einstellungen je Konto (Untereintrag)
CONF_MODE = "mode"  # push | pull | both (nur JOYclub; sonst immer push)
MODE_PUSH = "push"
MODE_PULL = "pull"
MODE_BOTH = "both"
CONF_SSOAUTOID = "ssoautoid"
CONF_COOKIE_FILE = "cookie_file"
CONF_FLARESOLVERR = "flaresolverr"
CONF_SYNC = "sync"
CONF_TARGET = "target_calendar"
CONF_WAITLIST = "waitlist"
CONF_BOOKMARKED = "bookmarked"
CONF_CANCELLED = "cancelled"
CONF_DEFAULT_HOURS = "default_hours"
CONF_SCAN_HOURS = "scan_hours"
CONF_CLUBMAIL_MINUTES = "clubmail_minutes"
CONF_CLEAN_TITLE = "clean_title"
CONF_ABBREVIATIONS = "abbreviations"
CONF_DESCRIPTION = "description"
CONF_INVITE = "invite"

DESCRIPTION_SHORT = "short"
DESCRIPTION_FULL = "full"
DEFAULT_ABBREVIATIONS = "HÜ=H Ü"
ANSWER_YES = "yes"
ANSWER_NO = "no"
ANSWER_ASK = "ask"
DEFAULT_DEFAULT_HOURS = 6
DEFAULT_SCAN_HOURS = 6
DEFAULT_CLUBMAIL_MINUTES = 15

# Ereignisse (wie bisher bei ha-joyclub, mit neuem Namensraum)
EVENT_CREATED = "swinger_companion_event_created"
EVENT_END_GUESSED = "swinger_companion_end_time_guessed"
EVENT_RULE_LEARNED = "swinger_companion_end_time_learned"
EVENT_ASK_BOOKMARKED = "swinger_companion_bookmarked_pending"
EVENT_ASK_CANCELLED = "swinger_companion_cancelled_pending"
EVENT_DELETED = "swinger_companion_event_deleted"
EVENT_RETITLED = "swinger_companion_event_retitled"

SYNC_STORE_KEY = f"{DOMAIN}.kalender"
SIGNAL_ACCOUNT = f"{DOMAIN}_konto_{{}}"  # Termine/Nachrichten/Diagnose eines Kontos geändert (Untereintrag-ID)
