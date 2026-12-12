from saha_server.chunking import chunk_notes, chunk_pages, normalize


def test_normalize_joins_hyphenated_breaks_and_whitespace() -> None:
    assert normalize("elec-\ntric   current\n flows") == "electric current flows"


def test_chunks_respect_word_limit_and_keep_sentences_whole() -> None:
    sentence = "Current flows in a closed loop."  # 6 words
    chunks = chunk_pages([" ".join([sentence] * 5)], max_words=13)
    assert [c.text for c in chunks] == [f"{sentence} {sentence}"] * 2 + [sentence]
    assert all(c.page == 1 for c in chunks)


def test_long_sentence_is_split_on_words() -> None:
    chunks = chunk_pages([" ".join(["word"] * 25)], max_words=10)
    assert [len(c.text.split()) for c in chunks] == [10, 10, 5]


def test_chunks_never_span_pages_and_skip_blank_pages() -> None:
    chunks = chunk_pages(["Page one text.", "   ", "Page three text."])
    assert [(c.page, c.text) for c in chunks] == [(1, "Page one text."), (3, "Page three text.")]


def test_notes_drop_markdown_markers_and_keep_paragraphs_apart() -> None:
    chunks = chunk_notes("# Heading\n\n- First point.\n- Second point.\n\nNext paragraph.")
    assert [c.text for c in chunks] == ["Heading", "First point. Second point.", "Next paragraph."]
    assert all(c.page is None for c in chunks)
