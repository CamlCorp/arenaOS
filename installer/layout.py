# Writes installer/DS_Store: the installer window's size, background and icon places, in Finder's own format.
# dist.js copies it into each disk image. Only needed again when the numbers below change:
#   pip install ds_store mac_alias && python3 installer/layout.py <a mounted mac.are.na volume, writable>
import os, shutil, sys
from ds_store import DSStore
from mac_alias import Alias

vol = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__))
WIDTH, HEIGHT, TITLE_BAR = 660, 420, 28
picture = Alias.for_file(os.path.join(vol, '.background', 'background.tiff'))
picture.volume.posix_path = '/Volumes/mac.are.na'   # wherever this one happens to be mounted
store = os.path.join(vol, '.DS_Store')
if os.path.exists(store): os.remove(store)
with DSStore.open(store, 'w+') as d:
    d['.']['vSrn'] = ('long', 1)
    d['.']['bwsp'] = {
        'WindowBounds': '{{420, 260}, {%d, %d}}' % (WIDTH, HEIGHT + TITLE_BAR),
        'ShowStatusBar': False, 'ShowPathbar': False, 'ShowToolbar': False, 'ShowTabView': False,
        'ShowSidebar': False, 'ContainerShowSidebar': False, 'SidebarWidth': 0, 'PreviewPaneVisibility': False,
    }
    d['.']['icvl'] = ('type', 'icnv')
    d['.']['icvp'] = {
        'viewOptionsVersion': 1, 'backgroundType': 2,
        'backgroundImageAlias': picture.to_bytes(),
        'backgroundColorRed': 0.0, 'backgroundColorGreen': 0.0, 'backgroundColorBlue': 0.0,
        'iconSize': 112.0, 'textSize': 10.0, 'gridSpacing': 100.0, 'gridOffsetX': 0.0, 'gridOffsetY': 0.0,
        'arrangeBy': 'none', 'labelOnBottom': True, 'showIconPreview': True, 'showItemInfo': False,
        'scrollPositionX': 0.0, 'scrollPositionY': 0.0,
    }
    # icon centres, level with the line. Finder's names are small so they stay clear of the drawn ones
    d['mac.are.na.app']['Iloc'] = (160, 176)
    d['Applications']['Iloc'] = (477, 176)
shutil.copyfile(store, os.path.join(here, 'DS_Store'))
