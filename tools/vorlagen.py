#!/usr/bin/env python3
"""Erzeugt die Vorlagen (Advanced-Output-Presets + Visualizer-Projekte) in toolkit/beispiele.

Grundlage ist das Beispiel-Preset PopUp26.xml: Dessen Screen und Slice werden kopiert und
angepasst, damit die Vorlagen genauso aufgebaut sind wie echte Arena-Presets.

Annahmen für alle Vorlagen (noch kein Server, keine Walls bekannt):
  - jeder Ausgang ist ein 3G-SDI-Ausgang mit 1920×1080, hier als virtueller Screen „SDI n“.
    Vor Ort in Arena beim Screen das echte Gerät (z. B. DeckLink) wählen.
  - dazu ein Screen „PVW“ mit der ganzen Composition für den Vorschau-Monitor.
    Der Visualizer blendet ihn aus.

Start:  python3 tools/vorlagen.py
"""
import copy
import os
import random
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
BEISPIELE = os.path.join(HERE, '..', 'toolkit', 'beispiele')
BASIS = os.path.join(BEISPIELE, 'presets', 'PopUp26.xml')
SDI = (1920, 1080)


def fit(w, h, box_w, box_h):
    """Rechteck w×h in box_w×box_h einpassen, mittig (für Ausgänge, die kleiner sind als der Slice)."""
    s = min(box_w / w, box_h / h, 1.0)
    return ((box_w - w * s) / 2, (box_h - h * s) / 2, w * s, h * s)


def set_rect(el, x, y, w, h):
    for v, (px, py) in zip(el.findall('v'), [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]):
        v.set('x', f'{px:g}')
        v.set('y', f'{py:g}')


def remap_warper(warper, old, new):
    """Alle Punkte im Warper vom alten Ausgabe-Rechteck auf das neue umrechnen."""
    ox, oy, ow, oh = old
    nx, ny, nw, nh = new
    for v in warper.iter('v'):
        fx = (float(v.get('x')) - ox) / ow if ow else 0
        fy = (float(v.get('y')) - oy) / oh if oh else 0
        v.set('x', f'{nx + fx * nw:g}')
        v.set('y', f'{ny + fy * nh:g}')


def make_slice(template, name, inp, out):
    sl = copy.deepcopy(template)
    sl.set('uniqueId', str(random.randint(10**12, 10**13 - 1)))
    sl.find("./Params[@name='Common']/Param[@name='Name']").set('value', name)
    sl.find("./Params[@name='Common']/Param[@name='Enabled']").set('value', '1')
    old_out = sl.find('OutputRect').findall('v')
    xs, ys = [float(v.get('x')) for v in old_out], [float(v.get('y')) for v in old_out]
    old = (min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys))
    set_rect(sl.find('InputRect'), *inp)
    set_rect(sl.find('OutputRect'), *out)
    remap_warper(sl.find('Warper'), old, out)
    return sl


def make_screen(template_screen, slice_template, name, n, size, slices):
    sc = copy.deepcopy(template_screen)
    sc.set('uniqueId', str(random.randint(10**12, 10**13 - 1)))
    sc.find("./Params/Param[@name='Name']").set('value', name)
    layers = sc.find('layers')
    for old in list(layers):
        layers.remove(old)
    for sname, inp in slices:
        out = fit(inp[2], inp[3], *size)
        layers.append(make_slice(slice_template, sname, inp, out))
    dev = sc.find('./OutputDevice/OutputDeviceVirtual')
    dev.set('name', name)
    dev.set('deviceId', f'VirtualScreen {n}')
    dev.set('idHash', str(random.randint(10**18, 10**19 - 1)))
    dev.set('width', str(size[0]))
    dev.set('height', str(size[1]))
    for pname, val in (('Width', size[0]), ('Height', size[1])):
        p = dev.find(f".//ParamRange[@name='{pname}']")
        if p is not None:
            p.set('value', str(val))
    return sc


def make_preset(name, comp, outputs):
    """outputs: [(Screen-Name, [(Slice-Name, (x, y, w, h)), …]), …]; PVW wird automatisch angehängt."""
    tree = ET.parse(BASIS)
    root = tree.getroot()
    root.set('name', name)
    setup = root.find('ScreenSetup')
    setup.find('CurrentCompositionTextureSize').set('width', str(comp[0]))
    setup.find('CurrentCompositionTextureSize').set('height', str(comp[1]))
    screens = setup.find('screens')
    template_screen = screens.find('Screen')
    slice_template = template_screen.find('.//Slice')
    for old in list(screens):
        screens.remove(old)
    outputs = outputs + [('PVW', [('Vorschau', (0, 0, comp[0], comp[1]))])]
    for n, (sname, slices) in enumerate(outputs, 1):
        screens.append(make_screen(template_screen, slice_template, sname, n, SDI, slices))
    ET.indent(tree, '\t')
    tree.write(os.path.join(BEISPIELE, 'presets', name + '.xml'), encoding='utf-8', xml_declaration=True)


KOPF = '''# Wall-Visualizer – Aufbau-Skript (Befehle: Knopf „Befehle“)
# {hinweis}
preset "{preset}"

# Bühne & Umgebung
umgebung stadt
look nacht
stil zeichnung
linien an
buehne breite={buehne} tiefe=10 hoehe=1.5 dachhoehe={dach} ueberstand=1 dach=an seiten=an rueckwand=an pa=an licht=an
publikum anzahl=8000 dichte=2
foh auto
zeit 21:30
himmelsrichtung 0

# Walls (y = Unterkante über Boden, dreh in Grad); Größen geschätzt, vor Ort mit echten Maßen ersetzen
pitch 3.9
'''


def make_setup(name, preset, hinweis, buehne, dach, walls):
    text = KOPF.format(hinweis=hinweis, preset=preset, buehne=buehne, dach=dach)
    text += ''.join(f'wall "{n}" {a}\n' for n, a in walls)
    with open(os.path.join(BEISPIELE, 'setups', name + '.txt'), 'w', encoding='utf-8') as f:
        f.write(text)


def main():
    random.seed(26)  # gleiche IDs bei jedem Lauf, damit Git nur echte Änderungen zeigt

    p = 'Vorlage Breite Wall'
    make_preset(p, (3840, 1080), [
        ('SDI 1', [('Breite Wall A', (0, 0, 1920, 1080))]),
        ('SDI 2', [('Breite Wall B', (1920, 0, 1920, 1080))]),
    ])
    make_setup(p, p, 'Eine breite LED-Wall hinter der Band, über zwei SDI-Ausgänge gespeist.', 22, 12, [
        ('Breite Wall A', 'x=-4.5 y=2.2 z=-9.4 dreh=0 breite=9'),
        ('Breite Wall B', 'x=4.5 y=2.2 z=-9.4 dreh=0 breite=9'),
    ])

    p = 'Vorlage Links Mitte Rechts'
    make_preset(p, (5760, 1080), [
        ('SDI 1', [('Wall links', (0, 0, 1920, 1080))]),
        ('SDI 2', [('LED-Mitte', (1920, 0, 1920, 1080))]),
        ('SDI 3', [('Wall rechts', (3840, 0, 1920, 1080))]),
    ])
    make_setup(p, p, 'LED-Wall hinter der Band, links und rechts je eine Wall neben der Bühne (z. B. für Kamerabilder).', 18, 12, [
        ('Wall links', 'x=-15 y=4 z=0.5 dreh=12 breite=6'),
        ('LED-Mitte', 'x=0 y=2 z=-9.2 dreh=0 breite=11'),
        ('Wall rechts', 'x=15 y=4 z=0.5 dreh=-12 breite=6'),
    ])

    p = 'Vorlage Hochkant und Mitte'
    make_preset(p, (4080, 1920), [
        ('SDI 1', [('Wall links', (0, 0, 1080, 1920))]),
        ('SDI 2', [('LED-Mitte', (1080, 420, 1920, 1080))]),
        ('SDI 3', [('Wall rechts', (3000, 0, 1080, 1920))]),
    ])
    make_setup(p, p, 'Zwei Hochkant-Walls links und rechts, dazwischen eine Querformat-Wall. '
               'Hochkant-Ausgänge muss die LED-Firma drehen.', 18, 12, [
        ('Wall links', 'x=-7.2 y=1.8 z=-8.8 dreh=0 breite=3.4'),
        ('LED-Mitte', 'x=0 y=2.6 z=-9.2 dreh=0 breite=9'),
        ('Wall rechts', 'x=7.2 y=1.8 z=-8.8 dreh=0 breite=3.4'),
    ])


if __name__ == '__main__':
    main()
