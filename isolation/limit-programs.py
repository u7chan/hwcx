import ctypes
import os
import struct
import sys

SET_NO_NEW_PRIVILEGES = 38
CREATE_RULESET = 444
ADD_RULE = 445
RESTRICT_SELF = 446
EXECUTE = 1
PATH_BENEATH = 1

libc = ctypes.CDLL(None, use_errno=True)


def call(number, *args):
    result = libc.syscall(number, *args)
    if result < 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))
    return result


def allow_programs_only_in(folders):
    handled = struct.pack("=Q", EXECUTE)
    ruleset = call(CREATE_RULESET, handled, ctypes.c_size_t(len(handled)), 0)
    for folder in folders:
        opened = os.open(folder, os.O_PATH)
        call(ADD_RULE, ruleset, PATH_BENEATH, struct.pack("=Qi", EXECUTE, opened), 0)
        os.close(opened)
    if libc.prctl(SET_NO_NEW_PRIVILEGES, 1, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "no_new_privs")
    call(RESTRICT_SELF, ruleset, 0)
    os.close(ruleset)


program_folders, *command = sys.argv[1:]
allow_programs_only_in(program_folders.split(":"))
os.execvp(command[0], command)
