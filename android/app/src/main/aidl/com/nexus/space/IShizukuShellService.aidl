package com.nexus.space;

interface IShizukuShellService {
    String exec(in String[] argv);
    void destroy();
}
