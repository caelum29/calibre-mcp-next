# Starts calibre-server through calibre-debug with Calibre's single-instance guard stubbed, so it
# runs while the Calibre GUI does. Only for the throwaway copy of the Test library `pnpm test-library:serve`
# makes: never point it at a personal Library. Arguments after `--` are calibre-server's own.
import sys

import calibre.utils.lock

calibre.utils.lock.singleinstance = lambda *args, **kwargs: True

from calibre.srv.standalone import main

sys.exit(main(sys.argv))
