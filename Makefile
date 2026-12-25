UUID := headroom@bowenaguero.github.io
SRC := $(UUID)
DIST := dist
ZIP := $(DIST)/$(UUID).shell-extension.zip
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

# Zip timestamps come from the last commit, so the same commit always packs to
# the same bytes. Override SOURCE_DATE_EPOCH to pin another time.
SOURCE_DATE_EPOCH ?= $(shell git log -1 --format=%ct 2>/dev/null || date +%s)
FILES := metadata.json extension.js prefs.js stylesheet.css $(wildcard $(SRC)/lib/*.js) $(wildcard $(SRC)/schemas/*.gschema.xml) $(wildcard $(SRC)/hooks/*.sh) $(wildcard $(SRC)/fonts/*)

.PHONY: all schemas test lint validate check pack install link uninstall clean

all: schemas

schemas:
	glib-compile-schemas --strict $(SRC)/schemas

test:
	gjs -m tests/usage.test.js
	gjs -m tests/history.test.js
	gjs -m tests/localUsage.test.js
	gjs -m tests/localLogs.test.js
	gjs -m tests/polling.test.js
	gjs -m tests/api.test.js
	gjs -m tests/activity.test.js
	gjs -m tests/activityStore.test.js
	gjs -m tests/panel.test.js
	gjs -m tests/context.test.js
	gjs -m tests/status.test.js
	gjs -m tests/windows.test.js
	gjs -m tests/updates.test.js

lint:
	@[ -d node_modules ] || npm ci --no-audit --no-fund
	npx eslint .

validate: schemas
	python3 scripts/ci/validate.py

# Everything CI runs on a pull request, except the GNOME Shell smoke tests.
check: lint validate test pack
	python3 scripts/ci/validate.py --zip $(ZIP)

pack:
	@command -v zip >/dev/null || { echo "zip is required"; exit 1; }
	rm -rf $(DIST)/stage $(ZIP)
	mkdir -p $(DIST)/stage
	cd $(SRC) && cp --parents $(patsubst $(SRC)/%,%,$(FILES)) $(CURDIR)/$(DIST)/stage/
	find $(DIST)/stage -exec touch -h -d @$(SOURCE_DATE_EPOCH) {} +
	find $(DIST)/stage -type d -exec chmod 755 {} + && find $(DIST)/stage -type f -exec chmod 644 {} +
	cd $(DIST)/stage && find . -type f | sed 's|^\./||' | LC_ALL=C sort | TZ=UTC zip -q -X -D -@ ../$(notdir $(ZIP))
	rm -rf $(DIST)/stage
	@echo "Built $(ZIP)"

install: pack
	./scripts/install.sh $(ZIP)

# Symlink the source tree instead of installing a zip, for development.
link: schemas
	mkdir -p $(dir $(INSTALL_DIR))
	ln -sfn $(CURDIR)/$(SRC) $(INSTALL_DIR)

uninstall:
	rm -rf $(INSTALL_DIR)

clean:
	rm -rf $(DIST) $(SRC)/schemas/gschemas.compiled
