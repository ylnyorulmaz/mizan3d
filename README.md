# Mizan vs. Emanet — Aralık (3B izometrik RTS prototipi)

Three.js + TypeScript + Vite. Model, görsel, ses dosyası ve ağ isteği yok; hepsi kodla üretilir.

```bash
npm install
npm run dev      # http://127.0.0.1:5317
npm run build    # tsc --noEmit + vite build → dist/
npm run preview  # http://127.0.0.1:5318
npm test         # simülasyon, skirmish ve denge testleri (≈1 dk)
```

Parametresiz açılış lobiye gider. `side` verilirse maç doğrudan başlar:
`?side=mizan|emanet&ai=cirak|usta|acimasiz&map=nehir|ikiz|vadi&seed=42&q=0..3` (`q` kaliteyi sabitler, 0 en yüksek).

| Dizin | İçerik |
|---|---|
| `src/config/balance.ts` | Tüm denge sayıları |
| `src/sim/` | 20 Hz deterministik simülasyon; Three.js bilmez, olayları `sim.events` ile bildirir |
| `src/render/` | Sahne, arazi, prosedürel modeller, savaş sisi |
| `src/render/VfxRenderer.ts` | Efekt sözlüğü; `LightPool.ts` (8 PointLight) ve `ParticlePool.ts` (tek çağrılık billboard havuzu) kullanır |
| `src/audio/` | Web Audio sentezi |
| `src/ui/` | Lobi, HUD, girdi, minimap, ayarlar |

## Skirmish

- **Zorluk:** Çırak, Usta, Acımasız. Hiçbirinde kaynak ya da hasar hilesi yok; yalnızca davranış değişir (`AI_LEVELS`). Acımasız erken genişler, meydanı zorlar ve korunmasız hat parçalarına sabotajcı yollar.
- **Haritalar:** Nehir Geçidi, İkiz Plato, Kırık Vadi (`MapGen.ts` içindeki `TEMPLATES`). Seed ayrıntıları değiştirir; haritalar 180° simetriktir.
- **Dem Fırtınası:** 2,5–3,5 dakikada bir, 15 sn uyarıdan sonra 30 sn. Dem üretimi +%25, bağlı boru ağı dışındaki makinelere +%6 tekleme, Arif büyüleri %15 daha kısa bekleme (`STORM`).

| Kısayol | İş |
|---|---|
| Çift tık | Ekrandaki aynı tür birimleri seç |
| `Tab` / `Shift+Tab` | Karma seçimde komut kartını sıradaki birim türüne geçir |
| `Y` (işçi seçili) | Teknoloji binası: Dökümhane / Hikmet Ocağı |
| `H` | Kırık hat bildirimi açıksa oraya git ve boştaki işçiye onart; yoksa son saldırı noktasına git |
| `?` / `F1` | Yardım; oyunu durdurur, kapanınca aynı hızla sürer |
| Büyü düğmesine sağ tık | Otomatik (OTO) ile elle (ELLE) kullanım arasında geç |
| `M`, ♪ | Sesi kapat, ses ve sarsıntı ayarları |

## Mekanikler

- **Dem girişimi:** Dem alanındaki makineler tekler (%18) ve yavaşlar. Bağlı boru hattı veya Otomat çevresinde tekleme %9'a iner, yavaşlama yarılanır; aynı alanda Emanet'in Dem yarıçapı %30, saldırı hızı %15 düşer.
- **Hat kopması:** Düşman bir boruyu ya da kanalı yıkarsa orada 3 sn yavaşlatan kaçak oluşur, kopan devam hattı hemen söner. Yıkım komutu kaçak üretmez.
- **Yüksek zemin:** Menzilliler alçaktaki hedefe +%15 menzil ve hasar, +2 görüş alır.
- **Aralık Düğümü:** Orta meydanı 6 sn rakipsiz tutan taraf +4 Dem ve +4 Verim/Adak /sn alır.
- **Kule ve kuşatma:** İşçi `R` (Tazyik Kulesi / Nöbet Taşı), kışla `E` (Raylı Batarya / Mühür Golemi). Batarya boru ağından uzakta her zaman %28 tekler. Tamir `T`.
- **Arif (Emanet büyücüsü):** Tekke `R`. Seçiliyken `Q` Ateş Topu (alan hasarı, binalara ×2), `W` Zincir Yıldırım (4 hedef, makineleri anında tekletir); emir yoksa kendisi atar. Bağlı boru alanında beklemeler %20 uzar. Üretim iptali `C`.
- **Kıvılcım Arabası (Mizan):** Kışla `R`. `Q` Alev Akışı (28 gaz/sn, ≈3,5 sn), `W` Kor Duvarı (35 gaz, 3,5 sn yanan şerit). Gaz biterse %35'e dolana kadar alev yok; bağlı boru yanında dolum +%40. Tekleme alevi 0,6 sn keser.
- **Teknoloji:** Dökümhane ve Hikmet Ocağı üçer kalıcı yükseltme (`UPGRADES`, `UPGRADE_FX`) ve birer destek birimi verir. Paratoner Zincir Yıldırım'ın ilk çarpmasını emer, çevresini topraklar, çatışma dışında makineleri tamir eder; Şifacı iyileştirir ve sönümlemeyi yarıya indirir (`SUPPORT`).
- **Bölge toprağı:** Bağlı boru hattı ve Mizan binaları çimeni kurutur, Emanet rezonans alanları yosunlandırır; kaynak kalkınca yavaşça söner (`Blight.ts`, yalnız görsel, en çok saniyede iki güncelleme).
- **Durum rozetleri:** Can barının yanında. Yeni durum eklemek için `STATUS` satırı, `Status.ts` kuralı ve `VfxRenderer.ts` içindeki `BADGE_ART` çizimi yeterlidir.

Kısıtlar: ışık havuzu sahnede hep 8 ışık tutar (sayı değişirse gölgelendiriciler yeniden derlenir, takılma olur).
Kare hızı 50'nin altında kalırsa çözünürlük ve gölge kalitesi kademeli düşer.
