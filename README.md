# My-E-Library

Okuyup bitirdiğin Kindle kitaplarını gerçek bir kitaplıkta görmek için küçük, yerel bir uygulama. `.azw3` dosyanı klasöre bırak, birkaç saniye içinde rafta yerini alsın.

*A local app that puts the Kindle books you have finished on a realistic bookshelf. The interface is in Turkish.*

![Kitaplık](docs/raf.png)

## Ne yapar?

- **Kalınlık gerçek:** Kitabın sırtı, metninin uzunluğuna göre kalınlaşır. Dosya boyutuna bakmaz; bol resimli kısa kitap ince kalır.
- **Alfabetik raf:** Kitaplar yazarın soyadına göre dizilir, aynı yazarın kitapları yan yana durur. İstersen kitap adına göre dizersin. Sıralama Türk alfabesine uyar (ç, ğ, ı/i, ö, ş, ü).
- **Canlı:** Klasöre kitap ekleyip çıkardığında raf kendiliğinden güncellenir.
- **Düzeltilebilir:** Adı ya da yazarı yanlış yazılmış kitabı raftan çekip düzeltirsin.
- **Dosyalarına dokunmaz:** Kitaplar yalnız okunur. Hiçbir bilgi internete gönderilmez.

![Kitap ayrıntısı](docs/ayrinti.png)

## Başlangıç

[uv](https://docs.astral.sh/uv/) gerekir.

```bash
git clone https://github.com/kayraozerk/My-E-Library.git
cd My-E-Library
uv run my-e-library
```

Tarayıcı açılır. Kitaplarını masaüstündeki `Kitaplarım` klasörüne at; klasör yoksa uygulama oluşturur. macOS'ta `My-E-Library.command` dosyasına çift tıklaman da yeter.

Önce örnek kitaplarla görmek istersen:

```bash
uv run my-e-library --demo
```

| Seçenek | Ne yapar |
|---|---|
| `--books KLASÖR` | Başka bir kitap klasörü kullanır (`MY_E_LIBRARY_BOOKS` da olur) |
| `--port 8765` | İlk denenecek port; doluysa sıradaki boş port açılır |
| `--no-browser` | Tarayıcıyı açmaz |

## Nasıl çalışır?

Uygulama AZW3 dosyasını kendisi okur, Calibre gerekmez. Metni açar, HTML'i ayıklar ve yaklaşık 1800 karakteri bir sayfa sayar. Bu yüzden sayfa sayısı basılı baskıyla aynı değildir, ama kitaplar arasında karşılaştırılabilir.

- `azw3.py`: MOBI/KF8 okuyucu
- `library.py`: klasör taraması ve SQLite önbelleği
- `server.py`: yalnız `127.0.0.1` üzerinde çalışan FastAPI sunucusu
- `static/`: derleme adımı olmayan arayüz

Kapaklar ve düzeltmeler macOS'ta `~/Library/Application Support/My-E-Library` altında tutulur.

## Sınırlar

- DRM'li kitapların korumasını kaldırmaz. Bilgileri okunabiliyorsa rafa koyar, uzunluğunu tahmin eder.
- KFX biçimini okumaz.
- macOS'ta geliştirildi. Linux'ta testleri geçer ama yazı tipleri farklı görünebilir.

## Geliştirme

```bash
uv sync
uv run pytest
uv run ruff check .
```

## Lisans

[MIT](LICENSE)
