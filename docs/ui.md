# Экран: карта DOM и стили

Все классы с префиксом `svz-`, все созданные узлы несут `data-svz-own`. Текст из карточек и чатов вставляется только через `textContent`.

## Дерево

```
div.svz-screen                      корень, position: fixed, z-index 30000   [role=dialog]
├─ header.svz-header
│  ├─ button.svz-back               назад
│  ├─ img.svz-avatar
│  └─ div.svz-title
│     ├─ div.svz-name
│     └─ div.svz-status             «в сети»
├─ div.svz-body                     обёртка ленты (position: relative)
│  ├─ main.svz-feed                 прокручиваемая лента
│  │  ├─ div.svz-empty              пустая переписка (атрибут hidden, когда есть сообщения)
│  │  ├─ div.svz-day                разделитель дня («Сегодня», «Вчера», «3 октября»)
│  │  └─ div.svz-msg.svz-msg--in | .svz-msg--out   [data-svz-id]
│  │     └─ div.svz-bubble
│  │        ├─ img.svz-img          0..n картинок
│  │        ├─ div.svz-text         текст (pre-wrap)
│  │        └─ span.svz-time
│  └─ button.svz-jump               «вниз» (hidden, пока лента у низа)
├─ div.svz-typing [hidden]          индикатор; внутри span.svz-typing-text
└─ footer.svz-composer
   ├─ div.svz-attach-preview [hidden]   img.svz-attach-img, button.svz-attach-clear
   ├─ div.svz-emoji-panel [hidden]      button.svz-emoji × 80
   ├─ div.svz-composer-row
   │  ├─ button.svz-attach          прикрепить фото
   │  ├─ textarea.svz-input         авто-высота
   │  ├─ button.svz-emoji-btn
   │  └─ button.svz-send
   └─ input.svz-file [hidden]       выбор файла
```

## Состояния

- `.svz-msg--pending` — сообщение сохраняется; `.svz-msg--failed` — не сохранилось.
- `[hidden]` на `svz-typing`, `svz-jump`, `svz-emoji-panel`, `svz-attach-preview`, `svz-empty` — правило `.svz-screen [hidden] { display: none !important }` менять нельзя.
- `html.svz-lock` — блокировка прокрутки страницы под экраном.
- Данные: `data-svz-id` у `.svz-msg`.

## Переменные `--svz-*` (определены на `.svz-screen`, значения из темы ST)

| Переменная | Красит |
|---|---|
| `--svz-bg` | фон экрана и ленты; должен быть непрозрачным (по умолчанию — цвет темы с альфой 1), иначе сквозь экран просвечивает чат таверны |
| `--svz-surface` | шапка, поле ввода (подложка), кнопка «вниз» |
| `--svz-text` | основной текст |
| `--svz-text-dim` | время, статус, разделители, подсказки |
| `--svz-bubble-in`, `--svz-bubble-out` | фон входящего и исходящего пузыря |
| `--svz-bubble-in-text`, `--svz-bubble-out-text` | цвет текста в пузырях |
| `--svz-accent` | акцент (сейчас — рамка непринятого сообщения) |
| `--svz-border` | границы шапки, поля ввода, панелей |
| `--svz-input-bg` | фон textarea |
| `--svz-tap` | минимальный размер зоны касания (44px) |
| `--svz-vh`, `--svz-vtop` | служебные: высота и сдвиг видимой области (выставляет скрипт при появлении клавиатуры); не переопределять |

Напрямую `--SmartThemeX` в правилах вне слоя переменных не использовать.

## Что можно менять

Безопасно: цвета, шрифты, радиусы, тени, отступы, размеры аватара и пузырей, фон, иконки внутри кнопок (текст кнопок задаётся скриптом, `aria-label` оставить), анимации.

Держат логику, не менять: `display`/`flex`/`overflow`/`min-height: 0` у `.svz-screen`, `.svz-body`, `.svz-feed` (иначе лента перестанет прокручиваться, а поле ввода уедет), `position`, `z-index`, `top`, `height` корня (клавиатура и safe-area), правило `[hidden]`, `html.svz-lock`, размеры зон касания 44px у кнопок, `max-height` у `.svz-input` и `.svz-emoji-panel`, `white-space: pre-wrap` у `.svz-text`. Классы и структуру DOM менять только вместе с `ui/screen.js`.
