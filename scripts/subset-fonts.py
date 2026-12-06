# 產生網頁用的精簡字型（只收錄遊戲畫面用到的字），輸出到 fonts/
# 用法：python scripts/subset-fonts.py <jf-openhuninn.ttf> <Fredoka 可變字型.ttf>
# 需要：pip install fonttools brotli
# 授權：兩者皆為 SIL OFL 1.1。粉圓有保留字型名稱（huninn、open huninn、Varela Round），
# 精簡後屬於「修改版」，所以字型內部名稱改為 ToastRound，並附上原授權檔。
import pathlib, re, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

root = pathlib.Path(__file__).resolve().parent.parent
out = root / 'fonts'
out.mkdir(exist_ok=True)

# 收集網頁用到的字：所有前端程式碼與 HTML 中的非 ASCII 字，加上英數與常用標點
text = ''.join(p.read_text(encoding='utf-8') for p in [*sorted((root / 'js').glob('*.js')), root / 'index.html'])
chars = {c for c in text if ord(c) > 0x7F and not (0xD800 <= ord(c) <= 0xDFFF)}
chars |= {chr(c) for c in range(0x20, 0x7F)}
chars |= set('，。、！？：；（）「」『』《》〈〉…—～・·％＋－×÷＝０１２３４５６７８９　')
chars = {c for c in chars if not (0x1F000 <= ord(c) <= 0x1FAFF or 0x2600 <= ord(c) <= 0x27BF or ord(c) in (0xFE0F, 0x200D))}  # emoji 交給系統
(out / 'charset.txt').write_text(''.join(sorted(chars)), encoding='utf-8')


def rename(font, family):
    for rec in font['name'].names:
        if rec.nameID in (1, 4, 16, 21):
            rec.string = family
        elif rec.nameID == 6:
            rec.string = family.replace(' ', '') + '-Regular'
        elif rec.nameID == 3:
            rec.string = family + ' subset'


def build(src, dst, family, unicodes, wght=None):
    font = TTFont(src)
    if wght is not None and 'fvar' in font:
        font = instancer.instantiateVariableFont(font, {'wght': wght, 'wdth': 100})
    opts = subset.Options()
    opts.flavor = 'woff2'
    opts.layout_features = ['*']
    opts.name_IDs = ['*']
    opts.notdef_outline = True
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=unicodes)
    sub.subset(font)
    if family:
        rename(font, family)
    font.flavor = 'woff2'
    font.save(dst)
    print(f'{dst.name}: {dst.stat().st_size // 1024} KB, {len(unicodes)} 字')


build(sys.argv[1], out / 'toast-round.woff2', 'ToastRound', [ord(c) for c in chars])
build(sys.argv[2], out / 'fredoka-bold.woff2', None, [ord(c) for c in '0123456789'], wght=700)
