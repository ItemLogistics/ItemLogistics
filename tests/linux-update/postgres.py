# Helpers of the scenarios with PostgreSQL (postgres.sh, docs/linux-tests.md), run inside the test container.
#
#   python3 postgres.py sql                          SQL as the scenarios write it for SQLite, from standard input, in the words of PostgreSQL
#   python3 postgres.py guide <file> <heading> <language> <n>    the n-th block of code of that language below the heading of a document
#   python3 postgres.py type <command> [<prompt> <answer>]...    runs the command at a terminal of its own and answers each prompt; its exit
#                                                    code, 99 when a prompt did not come, 98 when it did not end within 5 minutes
import os
import pty
import re
import select
import signal
import sys
import time


def sql(text):
    """The names of our tables and columns have a capital and a small letter, which PostgreSQL keeps only in quotes; our SQL words do not."""
    text = re.sub(r"json_extract\(([\w.]+), '\$\.(\w+)'\)", r"(CAST(\1 AS json) ->> '\2')", text)
    text = re.sub(r"group_concat\(([^()]*), ('[^']*')\)", r'string_agg(CAST(\1 AS text), \2)', text)
    parts = re.split(r"""('(?:[^']|'')*'|"[^"]*")""", text)
    return ''.join(p if i % 2 else re.sub(r'\b([A-Z]\w*[a-z]\w*)\b', r'"\1"', p) for i, p in enumerate(parts))


def guide(path, heading, language, number):
    with open(path, encoding='utf-8') as f:
        lines = f.read().split('\n')
    level = next(re.match('#+', line).group() for line in lines if re.fullmatch('#+ ' + re.escape(heading), line))
    begin = lines.index(f'{level} {heading}') + 1
    blocks, block = [], None
    for line in lines[begin:]:
        fence = re.fullmatch(r'( *)```(\w*)', line)
        if fence and block is None:
            block = (fence.group(2), len(fence.group(1)), [])
        elif fence:
            blocks.append(block)
            block = None
        elif block is not None:
            block[2].append(line[block[1]:])
        elif re.match(f'#{{1,{len(level)}}} ', line):
            break
    return '\n'.join([b[2] for b in blocks if b[0] == language][number - 1])


def typed(command, answers, limit=300):
    pid, terminal = pty.fork()
    if pid == 0:
        os.execvp('sh', ['sh', '-c', command])
    said, seen, end = '', 0, time.time() + limit
    while True:
        if time.time() > end:  # it asks for more, or hangs
            os.killpg(pid, signal.SIGKILL)
            os.waitpid(pid, 0)
            print(said.replace('\r', ''))
            print(f'stopped after {limit} s')
            return 98
        if select.select([terminal], [], [], 0.2)[0]:
            try:
                got = os.read(terminal, 4096)
            except OSError:  # its other side is closed
                break
            if not got:
                break
            said += got.decode('utf-8', 'replace')
        if answers and answers[0] in said[seen:]:
            seen = len(said)
            time.sleep(0.3)  # a prompt for a password throws away what was typed before it switched the echo off
            os.write(terminal, (answers[1] + '\n').encode())
            answers = answers[2:]
    print(said.replace('\r', ''), end='')
    return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]) if not answers else 99


if __name__ == '__main__':
    what, *rest = sys.argv[1:]
    if what == 'sql':
        print(sql(sys.stdin.read()))
    elif what == 'guide':
        print(guide(rest[0], rest[1], rest[2], int(rest[3])))
    elif what == 'type':
        sys.exit(typed(rest[0], rest[1:]))
    else:
        sys.exit(f'unknown: {what}')
