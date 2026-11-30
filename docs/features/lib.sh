# Biblioteca dos contratos de aceite (docs/features/*/contrato.md).
# Uso: na raiz do checkout, `. docs/features/lib.sh` no início de cada item.
# O estado entre itens (portas, TAG, ids de evento, cookies) fica em arquivos de $J,
# nunca em variáveis ou funções do shell, porque cada item pode rodar numa chamada nova.

J=/tmp/catraca-aval-$(printf %s "$(basename "$PWD")" | tr -c 'A-Za-z0-9._-' _)
mkdir -p "$J"

# Valores exportados na chamada vencem; sem eles vale o que `fresh` gravou em $J/env.
_cp=${CATRACA_PORT-}; _cn=${COMPOSE_PROJECT_NAME-}
[ ! -f "$J/env" ] || . "$J/env"
[ -z "$_cp" ] || export CATRACA_PORT=$_cp
[ -z "$_cn" ] || export COMPOSE_PROJECT_NAME=$_cn
_url() { WEB=http://localhost:${CATRACA_PORT:-4310}; PROJ=${COMPOSE_PROJECT_NAME:-catraca}; }
_url

[ -f "$J/tag" ] || echo $RANDOM$RANDOM > "$J/tag"
TAG=$(cat "$J/tag")
[ ! -f "$J/ids" ] || . "$J/ids"

# fresh: começa uma avaliação nova (apaga $J, sorteia TAG e grava as portas da chamada).
fresh() {
  rm -rf "$J"; mkdir -p "$J"; unset CATRACA_PORT COMPOSE_PROJECT_NAME E1 E2 E3
  [ -z "$_cp" ] || { export CATRACA_PORT=$_cp; echo "export CATRACA_PORT=$_cp" >> "$J/env"; }
  [ -z "$_cn" ] || { export COMPOSE_PROJECT_NAME=$_cn; echo "export COMPOSE_PROJECT_NAME=$_cn" >> "$J/env"; }
  _url; echo $RANDOM$RANDOM > "$J/tag"; TAG=$(cat "$J/tag")
}

# Datas no fuso -03:00, sem depender do fuso da máquina nem do date GNU.
day() { node -e "console.log(new Date(Date.now()+($1)*864e5-108e5).toISOString().slice(0,10))"; }   # AAAA-MM-DD daqui a $1 dias
brt() { node -e "console.log(new Date(Date.now()+($1)*36e5-108e5).toISOString().slice(0,16))"; }    # AAAA-MM-DDTHH:mm daqui a $1 horas
br() { local d; d=$(day "$1"); echo "${d:8:2}/${d:5:2}/${d:0:4}"; }                                    # dd/mm/aaaa daqui a $1 dias
NEXT=$(day 35)T20:00; NEXT2=$(day 36)T20:00; PAST=$(day -1)T20:00

# login NOME EMAIL [SENHA]: grava o cookie em $J/NOME.jar e imprime o status. Sem senha usa a da seed.
login() { curl -s -c "$J/$1.jar" -o /dev/null -w '%{http_code}\n' --data-urlencode "email=$2" --data-urlencode "password=${3-catraca123}" "$WEB/login"; }
logins() { login a org.a@catraca.test; login b org.b@catraca.test; login p participante@catraca.test; }

# mkevent JAR NOME LOTAÇÃO PREÇO DATA e edev JAR ID NOME LOCAL LOTAÇÃO PREÇO DATA: imprimem "status redirecionamento"
# (mkevent) ou o status (edev) e deixam o corpo da resposta em $J/last.html.
mkevent() { curl -s -b "$J/$1.jar" -o "$J/last.html" -w '%{http_code} %{redirect_url}\n' --data-urlencode "name=$2" --data-urlencode "venue=Bar $TAG" -d "capacity=$3" -d "price=$4" --data-urlencode "startsAt=$5" "$WEB/org/events"; }
edev() { curl -s -b "$J/$1.jar" -o "$J/last.html" -w '%{http_code}\n' --data-urlencode "name=$3" --data-urlencode "venue=$4" -d "capacity=$5" -d "price=$6" --data-urlencode "startsAt=$7" "$WEB/org/events/$2"; }

# q "SQL": consulta no banco do produto (um valor por linha, sem cabeçalho).
q() { docker compose exec -T db psql -U postgres -tAc "$1" | tr -d '\r'; }

# keep NOME VALOR: define a variável e a grava em $J/ids para os próximos itens.
keep() { eval "$1=$2"; echo "$1=$2" >> "$J/ids"; }
