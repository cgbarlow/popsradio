# Host tests for the shared C core. The same .c files build inside ESP-IDF unchanged.
# Always rebuilds: macOS make compares times to the second, so quick edits can look up to date.
CC ?= cc
CFLAGS = -std=c11 -Wall -Wextra -Werror -pedantic -g -fsanitize=address,undefined
# Every test_*.c is its own test program, built with every other .c file here. A new module is
# a new pair of files, so two branches can each add one without editing this file.
SRCS = $(filter-out test_%.c,$(wildcard *.c))
TESTS = $(patsubst %.c,%,$(wildcard test_*.c))

# test_pairing.c includes the vendored TweetNaCl, whose sigma[16] = "expand 32-byte k" leaves
# out the terminating null on purpose, as C allows. Apple clang 21 warns about it and -Werror
# stops the tests at test_pairing (#512). The warning is turned off for that one program, and
# only when the compiler knows the warning, so nothing else changes and gcc builds as before.
TWEETNACL_WARNING = -Wunterminated-string-initialization
NO_TWEETNACL_WARNING = $(shell $(CC) $(TWEETNACL_WARNING) -Werror -x c -c /dev/null -o /dev/null >/dev/null 2>&1 && echo -Wno-unterminated-string-initialization)

test:
	@for t in $(TESTS); do echo "== $$t"; extra=; \
	  case $$t in test_pairing) extra="$(NO_TWEETNACL_WARNING)";; esac; \
	  $(CC) $(CFLAGS) $$extra -o $$t $(SRCS) $$t.c -lm && ./$$t || exit 1; done

# Writes the five Radio sounds into out/ as WAV files, for listening to.
wavs:
	@mkdir -p out && $(CC) $(CFLAGS) -I. -o out/wavs $(SRCS) tools/wavs.c -lm && ./out/wavs out

# Writes the voice-activity vectors into vectors/vad/ again, with core/vad.c's Turns for each.
vad-vectors:
	@mkdir -p out vectors/vad && $(CC) $(CFLAGS) -I. -o out/vad-vectors $(SRCS) tools/vad_vectors.c -lm && ./out/vad-vectors vectors/vad

clean:
	rm -rf $(TESTS) *.dSYM out

.PHONY: test wavs vad-vectors clean
