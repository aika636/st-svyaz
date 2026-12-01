# Заметки об API SillyTavern

Проверено чтением исходников и на живом инстансе, ST 1.19.0.

- `POST /api/characters/chats` `{avatar_url, simple: true}` -> `[{file_name, file_id}]`; если у персонажа нет каталога чатов, ответ `{error: true}` (обрабатывается как пустой список).
- `POST /api/chats/get` `{avatar_url, file_name}` (без `.jsonl`) -> массив `[заголовок, ...сообщения]`; для отсутствующего файла `[]`, при отсутствии каталога — `{}` (и каталог создаётся).
- `POST /api/chats/save` `{avatar_url, file_name, chat, force}` пишет файл целиком; проверка целостности (`chat_metadata.integrity` в заголовке) пропускается при `force: true` или отсутствии поля.
- Контекст: `getRequestHeaders`, `characters`, `characterId` (строка, может быть `undefined`), `groupId`, `name1` — доступны.
- Вложения в сообщениях 1.19: `extra.media: [{url, type, source}]` (раньше `extra.image`).
- `POST /api/images/upload` `{image (base64), format, ch_name, filename}` -> `{path}`; путь относительный к корню сервера, годится как `src`.
- `node --test test/` на Node 24 не находит тесты (аргумент трактуется как модуль); работает `node --test` без аргумента и `node --test test/*.test.js`.
