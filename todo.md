# To do

## 2.1

### Typed template values

A template cannot say which values it needs, so a missing value prints as nothing. Let it list them at the top:

```torx
@params {
   name: string;
   total: number;
   note?: string;
}

<p>Hi @name, your total is @total.</p>
```

- [ ] Engine: report an error when a required value is missing.
- [ ] Command line: `torx email.html.torx --help` lists the values and their types.
- [ ] Command line: pass simple values without a JSON file, as in `torx email.html.torx name=Ada total=12`.
- [ ] VS Code extension: autocomplete and color the values.
