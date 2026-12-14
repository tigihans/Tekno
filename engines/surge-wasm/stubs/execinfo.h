#pragma once
static inline int backtrace(void **b, int n){(void)b;(void)n;return 0;}
static inline char **backtrace_symbols(void *const *b, int n){(void)b;(void)n;return 0;}
