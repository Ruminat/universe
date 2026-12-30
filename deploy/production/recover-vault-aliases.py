"""Derive missing private-card aliases from two verified SQLite snapshots."""
import argparse
from collections import defaultdict
from contextlib import closing
from pathlib import Path
import re
import sqlite3


def recover(before, after):
    with closing(sqlite3.connect(before.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("ATTACH DATABASE ? AS migrated", (after.resolve().as_uri() + "?mode=ro",))
        rows = db.execute("""
            SELECT v.user_id, c.id
            FROM vault_versions v
            LEFT JOIN migrated.private_cards c
                ON c.user_id=v.user_id AND c.kind='pin'
                AND c.revision=v.revision AND c.envelope=v.envelope
                AND c.name=v.name AND c.icon=v.icon
                AND c.separate_pin=v.separate_pin AND c.separate_key=v.separate_key
                AND c.position=(SELECT min(position) FROM migrated.private_cards WHERE user_id=v.user_id)
                AND NOT EXISTS (SELECT 1 FROM main.private_cards p WHERE p.user_id=v.user_id AND p.id=c.id)
            WHERE v.active=1 AND v.revision=(SELECT max(revision) FROM vault_versions WHERE user_id=v.user_id)
            ORDER BY v.user_id
        """).fetchall()
    matches = defaultdict(list)
    for user_id, card_id in rows:
        matches[user_id].append(card_id)

    statements = []
    for user_id, cards in matches.items():
        if len(cards) != 1 or not all(
            isinstance(value, str) and re.fullmatch(r"[0-9a-f]{32}", value)
            for value in (user_id, *cards)
        ):
            raise ValueError("snapshot pair does not identify every migrated card")
        card_id = cards[0]
        statements.append(f"""INSERT INTO private_card_aliases (user_id, card_id)
SELECT '{user_id}', '{card_id}'
WHERE EXISTS (
    SELECT 1 FROM private_cards WHERE user_id='{user_id}' AND id='{card_id}' AND kind='pin'
    UNION ALL
    SELECT 1 FROM deleted_private_cards WHERE user_id='{user_id}' AND id='{card_id}'
)
ON CONFLICT(user_id) DO NOTHING;""")
    return "\n".join(statements)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    args = parser.parse_args()
    try:
        print(recover(args.before, args.after))
    except (sqlite3.Error, ValueError) as error:
        raise SystemExit(f"Unable to reconcile vault aliases ({type(error).__name__})") from None
