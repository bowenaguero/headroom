UUID := headroom@bowenaguero.github.io
SRC := $(UUID)
DIST := dist
ZIP := $(DIST)/$(UUID).shell-extension.zip
INSTALL_DIR := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas test lint pack install link uninstall clean

all: schemas

schemas:
	glib-compile-schemas --strict $(SRC)/schemas

test:
	gjs -m tests/usage.test.js
	gjs -m tests/api.test.js

lint:
	npx --yes eslint@10 .

pack:
	@command -v zip >/dev/null || { echo "zip is required"; exit 1; }
	mkdir -p $(DIST)
	rm -f $(ZIP)
	cd $(SRC) && zip -qr ../$(ZIP) metadata.json extension.js prefs.js stylesheet.css lib schemas/*.gschema.xml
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
