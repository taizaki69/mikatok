"""Keep the downloadable source limited to project files, excluding user media."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

with ZipFile('dist/source.zip','w',ZIP_DEFLATED) as archive:
    for name in ['package.json','package-lock.json','build.mjs','archive.py','README.md','LICENSE',
                 'docs/desktop.png','docs/mobile.png','docs/development.md','THIRD_PARTY.md','.gitignore','.github/workflows/pages.yml','.github/workflows/compatibility.yml']:
        archive.write(name)
    for directory,extensions in [('engine',['py']),('public',['js','html','css','svg']),
                                 ('tests',['mjs'])]:
        for ext in extensions:
            for path in Path(directory).glob('*.'+ext):
                archive.write(path)
    for path in Path('licenses').iterdir():
        archive.write(path)
