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
	mkdir -p $(DIST)
	gnome-extensions pack --force --out-dir=$(DIST) \
		--extra-source=lib --extra-source=icons \
		$(SRC)

install: pack
	gnome-extensions install --force $(ZIP)
	@echo "Installed. Log out and back in (Wayland) or press Alt+F2, r (X11), then run:"
	@echo "  gnome-extensions enable $(UUID)"

# Symlink the source tree instead of installing a zip, for development.
link: schemas
	mkdir -p $(dir $(INSTALL_DIR))
	ln -sfn $(CURDIR)/$(SRC) $(INSTALL_DIR)

uninstall:
	rm -rf $(INSTALL_DIR)

clean:
	rm -rf $(DIST) $(SRC)/schemas/gschemas.compiled
