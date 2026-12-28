"""Refresh the catalogue without re-importing all of it.

Gutendex's own `updatecatalog` re-imports every one of ~80k books on each
run, a dozen queries apiece, which took about 86 minutes. Most weeks only a
few hundred books are new, and an existing book's only field that moves is
its download count. So:

  refreshcatalog            new books only (weekly)
  refreshcatalog --counts   new books, and every book's download count (monthly)

Both fetch the same archive as updatecatalog and drop books Project
Gutenberg has removed, exactly as it does. New books go through Gutendex's
own importer (put_catalog_in_db), pointed at a directory holding only them,
so a new book is stored exactly as a full import would store it.
"""
import os
import re
import shutil
import tempfile
import urllib.request
from subprocess import call

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from books.management.commands import updatecatalog as uc
from books.models import Book

DOWNLOADS = re.compile(rb'<pgterms:downloads[^>]*>\s*(\d+)\s*<')
# Fewer than this in the archive is a broken download, not a catalogue.
MIN_BOOKS = 1000


def book_ids(names):
    return sorted(int(n) for n in names if n.isdigit())


class Command(BaseCommand):
    help = 'Imports only books not yet in the catalogue; --counts also refreshes download counts.'

    def add_arguments(self, parser):
        parser.add_argument('--counts', action='store_true', help='also refresh every download count')

    def handle(self, *args, counts=False, **options):
        temp = uc.TEMP_PATH
        # A run killed half way leaves its temp directory behind.
        shutil.rmtree(temp, ignore_errors=True)
        os.makedirs(temp)
        try:
            self.stdout.write('downloading catalogue')
            urllib.request.urlretrieve(uc.URL, uc.DOWNLOAD_PATH)
            if call(['tar', 'fjx', uc.DOWNLOAD_PATH, '-C', temp]) != 0:
                raise CommandError('could not unpack the catalogue')

            source, target = uc.MOVE_SOURCE_PATH, uc.MOVE_TARGET_PATH
            os.makedirs(target, exist_ok=True)
            latest = uc.get_directory_set(source)
            if len(latest) < MIN_BOOKS:
                raise CommandError(f'catalogue looks truncated: {len(latest)} books')

            # Books Project Gutenberg no longer lists, as updatecatalog does.
            stale = book_ids(uc.get_directory_set(target) - latest)
            Book.objects.filter(gutenberg_id__in=stale).delete()
            for i in stale:
                shutil.rmtree(os.path.join(target, str(i)), ignore_errors=True)
            if call(['rsync', '-a', '--delete-after', source + '/', target]) != 0:
                raise CommandError('could not replace the catalogue files')

            known = set(Book.objects.values_list('gutenberg_id', flat=True))
            ids = book_ids(latest)
            fresh = [i for i in ids if i not in known]
            self.stdout.write(f'{len(stale)} removed, {len(fresh)} new')
            if fresh:
                only = tempfile.mkdtemp(dir=temp)
                for i in fresh:
                    os.symlink(os.path.join(target, str(i)), os.path.join(only, str(i)))
                # put_catalog_in_db reads the directory from settings each call.
                saved = settings.CATALOG_RDF_DIR
                settings.CATALOG_RDF_DIR = only
                try:
                    uc.put_catalog_in_db()
                finally:
                    settings.CATALOG_RDF_DIR = saved

            if counts:
                # From the archive just unpacked, not the rsynced copy: rsync
                # skips a file whose size and time match, and a count can
                # change without changing either.
                self.refresh_counts(source, ids)
        finally:
            shutil.rmtree(temp, ignore_errors=True)

    def refresh_counts(self, rdf_dir, ids):
        books = {b.gutenberg_id: b for b in Book.objects.only('id', 'gutenberg_id', 'download_count')}
        changed = []
        for i in ids:
            book = books.get(i)
            if book is None:
                continue
            try:
                with open(os.path.join(rdf_dir, str(i), f'pg{i}.rdf'), 'rb') as f:
                    match = DOWNLOADS.search(f.read())
            except OSError:
                continue
            count = int(match.group(1)) if match else None
            if count is not None and count != book.download_count:
                book.download_count = count
                changed.append(book)
        Book.objects.bulk_update(changed, ['download_count'], batch_size=2000)
        self.stdout.write(f'{len(changed)} download counts updated')
