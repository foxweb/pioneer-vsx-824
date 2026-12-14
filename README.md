# Pioneer VSX-824

![Pioneer VSX-824 — ресивер и пульт](vsx-824.png)

Управление ресивером Pioneer по локальной сети (IP remote, TCP 8102). Проверено на модели `VSX-824/SYXEV8`; у других прошивок ответы могут отличаться.

iControlAV5 использует тот же протокол. Отдельного REST API у ресивера нет.

Лицензия: [MIT](LICENSE).

## Настройка адресов

Скопируйте пример и укажите IP ресивера в вашей LAN:

```bash
cp .env.example .env
# отредактируйте RECEIVER_HOST
```

| Переменная | Назначение | По умолчанию |
|---|---|---|
| `RECEIVER_HOST` | IP ресивера | **обязательно** |
| `RECEIVER_PORT` | TCP IP remote | `8102` |
| `LISTEN` | Адрес, на котором слушает HTTP моста | `127.0.0.1` (локально), в Docker — `0.0.0.0` |
| `PORT` | Порт веб-пульта | `8765` |

Для проверок в терминале и примеров с vTuner ниже удобно задать shell-переменные (подставьте свои значения):

```bash
export RECEIVER_IP=192.168.0.100      # ресивер
export BRIDGE_HOST=192.168.0.10       # хост с мостом / Viritin
export ROUTER_IP=192.168.0.1
export RECEIVER_MAC=aabbccddeeff      # MAC без двоеточий, для loginXML
```

## Запуск демо

Браузер не открывает произвольный TCP; на VSX-824 нет HTTP-команд пульта (`/EventHandler.asp` → 404). `bridge.py` держит одно соединение на порт 8102 и отдаёт страницу.

```bash
export RECEIVER_HOST="$RECEIVER_IP"
python3 bridge.py
# или: python3 bridge.py --receiver "$RECEIVER_IP"
```

Открыть http://127.0.0.1:8765 (или `http://<LISTEN>:$PORT`).

## Docker (домашний сервер)

Хост должен быть в той же LAN, что и ресивер. В `.env` укажите `RECEIVER_HOST` и при необходимости `LISTEN=0.0.0.0`.

```bash
cp .env.example .env
docker compose build
docker compose up -d
```

Пульт: `http://<IP_сервера>:8765` (порт из `PORT` в `.env`).

Пока мост занят, ресивер обычно принимает только одно TCP-соединение на 8102. Доступ с телефона в LAN: `LISTEN=0.0.0.0` или `python3 bridge.py --listen 0.0.0.0 --receiver "$RECEIVER_IP"`. Авторизации нет — не выставляйте порт в интернет.

В меню ресивера включите **Network Standby**, иначе из standby сеть отключается и `PO` не доходит.

## Как устроено

1. Ресивер объявляется по UPnP как `MediaRenderer`. Карточка: `http://<RECEIVER_IP>:8080/description.xml`.
2. В ней `av:X_ipRemoteReady = 1` и `av:X_ipRemoteTcpPort = 8102` (или другой порт в вашей прошивке).
3. Клиент открывает TCP и шлёт строки ASCII с окончанием `\r\n`. Параметр перед кодом: `25FN`, не `FN=25`.
4. Ответы асинхронны. Примерно раз в 30 с приходит `R` — признак живой связи.
5. Между командами пауза ~100 мс, иначе команды теряются.

Порт Telnet (23) на этой модели обычно закрыт. `http://<RECEIVER_IP>/` — веб-настройки сети (GoAhead), не пульт. DLNA-сервисы в `description.xml` передают медиа, но не заменяют IP remote.

Пример идентификации (`?RGD`):

| Поле | Пример |
|---|---|
| Модель | `VSX-824/SYXEV8` |
| Ответ `?RGD` | `RGD<004><VSX-824/SYXEV8   ><E0>` |

MAC и прошивку смотрите в сетевом меню ресивера или в `description.xml`.

## Команды

| Действие | Команда | Типичный ответ |
|---|---|---|
| Питание? | `?P` | `PWR0` вкл., `PWR2` standby, `PWR1` сеть снята |
| Включить | `PO` | `PWR0` |
| Выключить | `PF` | `PWR2` |
| Громкость? | `?V` | `VOL019` |
| Громче / тише | `VU` / `VD` | `VOLxxx` |
| Задать уровень | `055VL` | `VOL055` |
| Mute? | `?M` | `MUT0` mute, `MUT1` звук |
| Mute вкл / выкл | `MO` / `MF` | `MUT0` / `MUT1` |
| Вход? | `?F` | `FN05` |
| Выбрать вход | `05FN` | `FN05` |
| След./пред. вход | `FU` / `FD` | `FNxx` |
| Модель | `?RGD` | `RGD<004><...>` |
| Список входов | `?RGF` | 64 цифры, позиция = код |
| Listening mode | `0005SR`, … | часто только `R` |
| Курсор | `CUP` … `CRT` | `R` |
| Play / Pause / Stop | `10PB` / `11PB` / `20PB` | `R` |

Громкость: `000` — мин., `161` — 0,0 дБ, шаг 0,5 дБ, верх ~`185` (+12 дБ). На экране: `(значение − 161) × 0,5`.

`?FL`, `?S`, `?AST` на многих прошивках отвечают только `R`. `E02` — недоступно, `E04` — неверная команда, `E06` — неверный параметр.

Цифра в `?RGF`: `0` нет входа, `1` есть, `2` есть и у источника свой UI (интернет-радио, USB).

Типичные коды входов:

| Код | Вход | Код | Вход |
|---|---|---|---|
| 01 | CD | 38 | Internet Radio |
| 05 | TV | 44 | Media Server |
| 25 | BD | 53 | Spotify |
| 56 | Bluetooth | 46 | AirPlay (часто сам) |

AirPlay (`46FN`) и DMR (`47FN`) командой выбора часто не переключаются.

Строка экрана источника: `GEP` (текст в UTF-8 в кавычках).

## Проверка с терминала

```bash
nc -z -G 3 "$RECEIVER_IP" 8102 && echo "8102 open"
nc -z -G 3 "$RECEIVER_IP" 23 && echo "23 open" || echo "23 closed"

printf '?P\r\n?V\r\n?M\r\n?F\r\n' | nc -w 3 "$RECEIVER_IP" 8102

curl -sS -m 5 "http://${RECEIVER_IP}:8080/description.xml"

nc "$RECEIVER_IP" 8102
```

## Свой каталог интернет-радио

Штатный каталог Pioneer (`pioneer.vtuner.com`, `pioneer2.vtuner.com`) недоступен. Ресивер по-прежнему обращается к этим именам. Нужен локальный DNS/прокси (например [Viritin](https://github.com/metamaxllc/viritin)) на `BRIDGE_HOST`, который отвечает за `*.vtuner.com` и отдаёт список станций по HTTP.

Страница сети ресивера: `http://<RECEIVER_IP>/`. **Apply** перезапускает сеть. `0.0.0.0` в поле IP отключает LAN — восстановление только с панели на TV.

Пример статической настройки (значения — ваши):

| Поле | Пример |
|---|---|
| IP Address | `$RECEIVER_IP` |
| Gateway | `$ROUTER_IP` |
| Primary DNS | `$BRIDGE_HOST` (сервер каталога) |
| Secondary DNS | `$ROUTER_IP` |

Основной DNS должен указывать на сервер каталога: иначе роутер может отдать мёртвый публичный адрес для `pioneer.vtuner.com`. Запасной DNS — на случай недоступности каталога.

Проверка с ПК в той же LAN:

```bash
dig +short @"$BRIDGE_HOST" pioneer.vtuner.com
dig +short @"$BRIDGE_HOST" silver.ru
curl -sS "http://${BRIDGE_HOST}/setupapp/pioneer/asp/BrowseXML/loginXML.asp?mac=${RECEIVER_MAC}"
```

Первая команда должна вернуть IP вашего каталога, вторая — адрес станции, третья — XML со списком.

Файл [`moscow-fm.ini`](moscow-fm.ini) — готовый каталог московских FM для [Viritin](https://github.com/Lueffe/viritin) (не обязателен для TCP-моста). Скопируйте в `config/stations.ini` (или укажите путь в `viritin.ini`) и включите локальный список станций.

Формат строки как в документации Viritin:

```ini
Название станции=http://поток|https://url-логотипа.png
```

Логотип опционален; Viritin подгоняет JPEG/PNG/GIF под экран ресивера. В `moscow-fm.ini` для всех станций уже указаны URL иконок (сайты вещателей, [Radio Browser](https://www.radio-browser.info/) и открытые изображения).
